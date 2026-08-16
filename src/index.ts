import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import { connectDB } from "./lib/db";
import authRouter from "./routes/auth";
import statusRouter from "./routes/status";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(
  cors({
    origin: ["https://www.evehelix.com"],
    credentials: true,
  }),
);
app.use("/auth", authRouter);
app.use("/", statusRouter);

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

async function start() {
  await connectDB();
  console.log("Connected to MongoDB");

  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
