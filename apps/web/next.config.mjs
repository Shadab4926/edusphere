// These two values are public by design; access is enforced by database rules.
export default {
  output: 'export',
  env: {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://vqowlickiwrpafpgcgnc.supabase.co',
    NEXT_PUBLIC_SUPABASE_KEY: process.env.NEXT_PUBLIC_SUPABASE_KEY || 'sb_publishable__Hvj-pXjGp0gpyMUqVGFSQ_bEWhnjoe',
  },
};
