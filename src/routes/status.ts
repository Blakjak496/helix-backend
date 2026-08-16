import { Router } from "express";
import { SystemStatus } from "../models/SystemStatus";
import { adminAuth } from "../lib/adminAuth";

const statusRouter = Router();

statusRouter.get("/status", async (_req, res) => {
  const doc = await SystemStatus.findOne();
  res.status(200).json({ ok: true, data: { status: doc?.status ?? null } });
});

statusRouter.put("/status", adminAuth, async (req, res) => {
  const { status } = req.body ?? {};
  if (![1, 2, 3].includes(status)) {
    res.status(400).json({ ok: false, message: "status must be 1, 2, or 3" });
    return;
  }

  await SystemStatus.findOneAndUpdate({}, { status }, { upsert: true });
  res.status(200).json({ ok: true });
});

export default statusRouter;
