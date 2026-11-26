import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

if (!url || !key) {
  throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY in .env.local');
}
if (key.startsWith('sb_secret_')) {
  throw new Error('A Supabase SECRET key is in VITE_SUPABASE_ANON_KEY. Use the publishable key instead.');
}

export const supabase = createClient(url, key);
