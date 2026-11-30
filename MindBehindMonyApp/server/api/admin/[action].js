// Vercel function: /api/admin/<action> — admin page API (see lib/admin.js). Password-protected.
import { defaultHandlers } from "../../lib/handlers.js";

export default function handler(req, res) {
  return defaultHandlers().admin(req, res);
}
