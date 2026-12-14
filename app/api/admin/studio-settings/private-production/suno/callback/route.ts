import {NextRequest,NextResponse} from 'next/server';
import {isHttpsRequest} from '@/server/middleware/request-origin';
export const dynamic='force-dynamic';export const runtime='nodejs';
export async function GET(req:NextRequest){
 const state=req.nextUrl.searchParams.get('state')||'',code=req.nextUrl.searchParams.get('code')||'';
 const valid=/^[A-Za-z0-9_-]{43}$/.test(state)&&code.length>0&&code.length<=1024;
 const target='/admin/studio-settings/private-production?suno='+(valid?'resume':'failed');
 // Commit a same-origin document before navigating, so Strict login cookies
 // are sent on the next navigation rather than a cross-site redirect chain.
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="1;url='+target+'"><title>SufiPulse Studio</title></head><body style="background:#0d1420;color:#d4af77;font-family:system-ui;text-align:center;padding:48px"><h1>SufiPulse Studio</h1><p>Returning to Studio Audio Settings...</p><a style="color:#d4af77" href="'+target+'">Continue to Studio Audio Settings</a></body></html>';
 const response=new NextResponse(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
 if(valid)response.cookies.set('suno_oauth_callback',JSON.stringify({state,code}),{httpOnly:true,sameSite:'lax',secure:isHttpsRequest(req),path:'/api/admin/studio-settings/private-production/suno',maxAge:300});
 return response;
}
