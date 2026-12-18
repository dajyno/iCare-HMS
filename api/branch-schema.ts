import { createClient } from "@supabase/supabase-js";

/**
 * Reports whether the operational branch-scope migration is present.
 * `patients.branch_id` is added by that migration, and probing with a filter
 * works even when the tenant has no patient rows.
 */
export default async function handler(req: any, res: any) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.VITE_SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return res.json({ ready: false });
  }

  try {
    const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error } = await supabaseAdmin
      .from("patients")
      .select("id")
      .eq("branch_id", "00000000-0000-0000-0000-000000000000")
      .limit(1);
    return res.json({ ready: !error });
  } catch {
    return res.json({ ready: false });
  }
}
