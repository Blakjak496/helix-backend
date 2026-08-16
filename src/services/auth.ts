import { Account } from "../models/Account";
import { Character, ICharacter } from "../models/Character";
import { encrypt, decrypt } from "../lib/crypto";
import { SsoResult, refreshTokens } from "./sso";
import { SessionPayload } from "../lib/session";

const REFRESH_MARGIN_MS = 5 * 60 * 1000;

function toTokenFields(sso: SsoResult) {
  return {
    eveCharacterName: sso.characterName,
    ownerHash: sso.ownerHash,
    corporationId: sso.corporationId,
    allianceId: sso.allianceId,
    accessTokenEncrypted: encrypt(sso.accessToken),
    refreshTokenEncrypted: encrypt(sso.refreshToken),
    tokenExpiresAt: new Date(Date.now() + sso.expiresIn * 1000),
    scopes: sso.scopes,
    needsRelink: false,
  };
}

export type CallbackOutcome =
  | { ok: true; session: SessionPayload }
  | { ok: false; reason: "character_linked_elsewhere" };

// eve_character_id is looked up first, always - not session state - so logging back in
// with any already-linked character resolves to the same account instead of a new one
export async function handleCallback(
  sso: SsoResult,
  existingSession: SessionPayload | null,
): Promise<CallbackOutcome> {
  let found = await Character.findOne({ eveCharacterId: sso.characterId });

  // owner_hash changed = character was sold/transferred since we linked it; treat as new
  if (found && found.ownerHash !== sso.ownerHash) {
    console.warn(
      `[auth] owner hash changed for character ${sso.characterId} - discarding stale link (was account ${found.accountId})`,
    );
    await found.deleteOne();
    found = null;
  }

  if (found) {
    if (existingSession && String(found.accountId) !== existingSession.accountId) {
      return { ok: false, reason: "character_linked_elsewhere" };
    }

    Object.assign(found, toTokenFields(sso));
    found.lastSyncedAt = new Date();
    await found.save();

    const accountId = String(found.accountId);
    const activeCharacterId = existingSession
      ? existingSession.activeCharacterId
      : String(found._id);

    return { ok: true, session: { accountId, activeCharacterId } };
  }

  const accountId = existingSession
    ? existingSession.accountId
    : String((await Account.create({}))._id);

  const created = await Character.create({
    accountId,
    eveCharacterId: sso.characterId,
    linkedAt: new Date(),
    lastSyncedAt: new Date(),
    ...toTokenFields(sso),
  });

  const activeCharacterId = existingSession
    ? existingSession.activeCharacterId
    : String(created._id);

  return { ok: true, session: { accountId, activeCharacterId } };
}

export type UnlinkOutcome =
  | { ok: true; loggedOut: false; session: SessionPayload }
  | { ok: true; loggedOut: true }
  | { ok: false; reason: "not_found" | "forbidden" };

export async function unlinkCharacter(
  session: SessionPayload,
  characterId: string,
): Promise<UnlinkOutcome> {
  const character = await Character.findById(characterId);
  if (!character) return { ok: false, reason: "not_found" };
  if (String(character.accountId) !== session.accountId) return { ok: false, reason: "forbidden" };

  await character.deleteOne();

  if (session.activeCharacterId !== characterId) {
    return { ok: true, loggedOut: false, session };
  }

  const fallback = await Character.findOne({ accountId: session.accountId });
  if (!fallback) return { ok: true, loggedOut: true };

  return {
    ok: true,
    loggedOut: false,
    session: { accountId: session.accountId, activeCharacterId: String(fallback._id) },
  };
}

export async function deleteAccount(session: SessionPayload): Promise<void> {
  await Character.deleteMany({ accountId: session.accountId });
  await Account.findByIdAndDelete(session.accountId);
}

export type SwitchOutcome =
  | { ok: true; session: SessionPayload }
  | { ok: false; reason: "not_found" | "forbidden" };

export async function switchActiveCharacter(
  session: SessionPayload,
  characterId: string,
): Promise<SwitchOutcome> {
  const character = await Character.findById(characterId);
  if (!character) return { ok: false, reason: "not_found" };
  if (String(character.accountId) !== session.accountId) return { ok: false, reason: "forbidden" };

  return { ok: true, session: { accountId: session.accountId, activeCharacterId: characterId } };
}

export type PublicCharacter = {
  id: string;
  eveCharacterId: number;
  eveCharacterName: string;
  corporationId: number;
  allianceId: number | null;
  scopes: string[];
  needsRelink: boolean;
  linkedAt: Date;
};

function toPublic(character: ICharacter): PublicCharacter {
  return {
    id: String(character._id),
    eveCharacterId: character.eveCharacterId,
    eveCharacterName: character.eveCharacterName,
    corporationId: character.corporationId,
    allianceId: character.allianceId,
    scopes: character.scopes,
    needsRelink: character.needsRelink,
    linkedAt: character.linkedAt,
  };
}

export async function getAccountCharacters(accountId: string): Promise<PublicCharacter[]> {
  const characters = await Character.find({ accountId }).sort({ linkedAt: 1 });
  return characters.map(toPublic);
}

async function refreshCharacterTokens(character: ICharacter): Promise<void> {
  let fresh: SsoResult;
  try {
    fresh = await refreshTokens(decrypt(character.refreshTokenEncrypted));
  } catch (err) {
    console.error(`[auth] token refresh failed for character ${character.eveCharacterId}:`, err);
    character.needsRelink = true;
    await character.save();
    return;
  }

  if (character.ownerHash !== fresh.ownerHash) {
    console.warn(
      `[auth] owner hash changed for character ${character.eveCharacterId} during background refresh - unlinking`,
    );
    await character.deleteOne();
    return;
  }

  Object.assign(character, toTokenFields(fresh));
  character.lastSyncedAt = new Date();
  await character.save();
}

export async function getValidAccessToken(characterId: string): Promise<string> {
  const character = await Character.findById(characterId);
  if (!character) throw new Error("Character not found");
  if (character.needsRelink) throw new Error("Character needs to be re-linked");

  if (character.tokenExpiresAt.getTime() - Date.now() <= REFRESH_MARGIN_MS) {
    await refreshCharacterTokens(character);
    if (character.needsRelink) throw new Error("Character needs to be re-linked");
  }

  return decrypt(character.accessTokenEncrypted);
}
