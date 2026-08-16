import crypto from "crypto";
import { Router, Response } from "express";
import { generatePkceChallenge, buildAuthorizeUrl, exchangeCode } from "../services/sso";
import {
  handleCallback,
  unlinkCharacter,
  switchActiveCharacter,
  getAccountCharacters,
  deleteAccount,
} from "../services/auth";
import {
  setOAuthStateCookie,
  consumeOAuthStateCookie,
  setSessionCookie,
  clearSessionCookie,
  getSession,
  requireAuth,
  AuthedRequest,
} from "../lib/session";

const authRouter = Router();

function getFrontendUrl(): string {
  const url = process.env.FRONTEND_URL;
  if (!url) throw new Error("FRONTEND_URL environment variable is not set");
  return url;
}

// /login and /link both just start the same redirect - callback decides the outcome
function startAuth(res: Response): void {
  const state = crypto.randomBytes(16).toString("base64url");
  const pkce = generatePkceChallenge();

  setOAuthStateCookie(res, { state, codeVerifier: pkce.verifier });
  res.redirect(buildAuthorizeUrl(state, pkce));
}

authRouter.get("/login", (_req, res) => startAuth(res));
authRouter.get("/link", (_req, res) => startAuth(res));

authRouter.get("/callback", async (req, res) => {
  const frontendUrl = getFrontendUrl();

  if (req.query.error) {
    res.redirect(`${frontendUrl}?authError=sso_denied`);
    return;
  }

  const code = req.query.code;
  const state = req.query.state;
  const oauthState = consumeOAuthStateCookie(req, res);

  if (
    typeof code !== "string" ||
    typeof state !== "string" ||
    !oauthState ||
    oauthState.state !== state
  ) {
    res.redirect(`${frontendUrl}?authError=invalid_state`);
    return;
  }

  try {
    const sso = await exchangeCode(code, oauthState.codeVerifier);
    const existingSession = getSession(req);
    const outcome = await handleCallback(sso, existingSession);

    if (!outcome.ok) {
      res.redirect(`${frontendUrl}?authError=${outcome.reason}`);
      return;
    }

    setSessionCookie(res, outcome.session);
    res.redirect(frontendUrl);
  } catch (err) {
    console.error("[auth] SSO callback failed:", err);
    res.redirect(`${frontendUrl}?authError=sso_failed`);
  }
});

authRouter.post("/logout", (_req, res) => {
  clearSessionCookie(res);
  res.status(200).json({ ok: true });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const session = (req as AuthedRequest).session;
  const characters = await getAccountCharacters(session.accountId);
  res.status(200).json({
    ok: true,
    data: {
      accountId: session.accountId,
      activeCharacterId: session.activeCharacterId,
      characters,
    },
  });
});

authRouter.post("/active-character", requireAuth, async (req, res) => {
  const session = (req as AuthedRequest).session;
  const { characterId } = req.body ?? {};

  if (typeof characterId !== "string") {
    res.status(400).json({ ok: false, message: "characterId is required" });
    return;
  }

  const outcome = await switchActiveCharacter(session, characterId);
  if (!outcome.ok) {
    res.status(outcome.reason === "not_found" ? 404 : 403).json({ ok: false, reason: outcome.reason });
    return;
  }

  setSessionCookie(res, outcome.session);
  res.status(200).json({ ok: true, data: outcome.session });
});

authRouter.delete("/characters/:id", requireAuth, async (req, res) => {
  const session = (req as AuthedRequest).session;
  const characterId = String(req.params.id);
  const outcome = await unlinkCharacter(session, characterId);

  if (!outcome.ok) {
    res.status(outcome.reason === "not_found" ? 404 : 403).json({ ok: false, reason: outcome.reason });
    return;
  }

  if (outcome.loggedOut) {
    clearSessionCookie(res);
    res.status(200).json({ ok: true, loggedOut: true });
    return;
  }

  setSessionCookie(res, outcome.session);
  res.status(200).json({ ok: true, loggedOut: false, data: outcome.session });
});

authRouter.delete("/account", requireAuth, async (req, res) => {
  const session = (req as AuthedRequest).session;
  await deleteAccount(session);
  clearSessionCookie(res);
  res.status(200).json({ ok: true });
});

export default authRouter;
