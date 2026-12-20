import { signedPublicGet, storageConfigured } from "@/lib/app/storage";

// Profile pictures and website images when R2 has no custom domain (R2_PUBLIC_URL unset): a redirect to a
// 7-day signed R2 URL, cached for a day. Only avatars/ and media/ are reachable; selfies never are.
const PUBLIC_KEY = /^(avatars\/\d+\/[a-z0-9]{1,20}\.jpg|media\/[a-z0-9-]{1,60}\.(png|jpe?g|webp|gif|svg|avif))$/;

export async function GET(_req: Request, ctx: RouteContext<"/files/[...key]">) {
  const key = (await ctx.params).key.join("/");
  if (!storageConfigured() || !PUBLIC_KEY.test(key)) return new Response("Not found", { status: 404 });
  return new Response(null, { status: 302, headers: { Location: await signedPublicGet(key), "Cache-Control": "public, max-age=3600, s-maxage=86400" } });
}
