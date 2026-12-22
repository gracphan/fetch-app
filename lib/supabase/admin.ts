// Server-only Supabase client with the service role key. It bypasses row-level
// security, so use it only for server-owned data (like the embedding cache),
// never for data a request should only see if it belongs to the user.

import { createClient } from '@supabase/supabase-js'

export function createAdminClient() {
    return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
}
