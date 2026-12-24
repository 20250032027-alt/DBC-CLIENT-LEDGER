// Keeps the free Supabase project from pausing. Supabase pauses a free
// project after about a week with too little database activity, and says a
// few requests a day are typically enough. Vercel calls this once a day (see
// "crons" in vercel.json), and it makes a few tiny reads.
//
// It uses the same public key the app does and isn't signed in, so row
// security gives it no client data. It only ever answers with a count.
const TABLES = ['settings', 'accounts', 'clients', 'vouchers', 'bills']

export async function GET() {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) return Response.json({ ok: false, error: 'Supabase settings are missing in Vercel' }, { status: 500 })

  const reached = await Promise.all(TABLES.map(async table => {
    try {
      const res = await fetch(`${url}/rest/v1/${table}?select=user_id&limit=1`, {
        headers: { apikey: key }, signal: AbortSignal.timeout(8000),
      })
      if (res.ok) return true
      // "Permission denied" (42501) is the database itself answering, so it counts.
      return (await res.json().catch(() => ({}))).code === '42501'
    } catch { return false }
  }))
  const count = reached.filter(Boolean).length
  // An error status makes a failed run stand out in Vercel's logs.
  return Response.json({ ok: count > 0, reached: count, of: TABLES.length },
    { status: count > 0 ? 200 : 502, headers: { 'Cache-Control': 'no-store' } })
}
