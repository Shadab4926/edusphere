import { createClient } from '@supabase/supabase-js';
export const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_KEY!);
const messages: Record<string, string> = {
  branch_limit_reached: 'Your plan has no more branches available.',
  subscription_inactive: 'Your trial or subscription has ended.',
  forbidden: 'You do not have permission to do this.',
  trial_already_used: 'This account has already created an institute.',
};
export const explain = (m: string) => messages[m] ?? m;
