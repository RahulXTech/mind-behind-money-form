// Vercel function: GET /api/plans → { plans: { "15min": { amount, minutes }, … } } (current prices for the website)
import { defaultHandlers } from "../lib/handlers.js";

export default function handler(req, res) {
  return defaultHandlers().plans(req, res);
}
