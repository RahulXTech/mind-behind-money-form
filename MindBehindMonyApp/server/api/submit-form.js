// Vercel function: POST /api/submit-form — saves the website form in MongoDB ("submissions")
import { defaultHandlers } from "../lib/handlers.js";

export default function handler(req, res) {
  return defaultHandlers().submitForm(req, res);
}
