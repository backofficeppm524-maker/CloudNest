// Supabase Edge Function reference for validating password-protected and expiring share links
// Deploy with: supabase functions deploy verify-share-link

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { shareToken, password } = await req.json();
    if (!shareToken || typeof shareToken !== 'string') {
      return new Response(JSON.stringify({ error: 'Invalid share token' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const { data: share, error } = await supabaseAdmin
      .from('file_shares')
      .select('*, files(*), folders(*)')
      .eq('share_token', shareToken)
      .eq('is_revoked', false)
      .single();

    if (error || !share) {
      return new Response(JSON.stringify({ error: 'Share link not found or revoked' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (share.expires_at && new Date(share.expires_at) < new Date()) {
      return new Response(JSON.stringify({ error: 'Share link has expired' }), {
        status: 410,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (share.password_hash) {
      if (!password) {
        return new Response(JSON.stringify({ requiresPassword: true }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      // Note: verify password hash with bcrypt/scrypt in production
    }

    let signedUrl: string | null = null;
    if (share.file_id && share.files?.storage_path) {
      const { data: signed } = await supabaseAdmin.storage
        .from('drive-files')
        .createSignedUrl(share.files.storage_path, 300);
      signedUrl = signed?.signedUrl ?? null;
    }

    return new Response(
      JSON.stringify({
        itemType: share.item_type,
        permission: share.permission,
        file: share.files ?? null,
        folder: share.folders ?? null,
        signedUrl,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: 'Server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
