import sharp from 'sharp';
import { isAdmin } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

type Context = { params: Promise<{ slug: string }> };
const maxBytes = 2 * 1024 * 1024;

async function changeLogo(request: Request, { params }: Context) {
  const db = await createClient();
  if (!(await isAdmin(db))) return Response.json({ error: 'Administrator access required' }, { status: 403 });
  const { slug } = await params;
  const { data: builder, error: lookupError } = await db.from('builder_profiles').select('id').eq('slug', slug).maybeSingle();
  if (lookupError) return Response.json({ error: 'Could not load builder' }, { status: 500 });
  if (!builder) return Response.json({ error: 'Builder not found' }, { status: 404 });

  let image: string | null = null;
  if (request.method === 'PUT') {
    const reader = request.body?.getReader();
    if (!reader) return Response.json({ error: 'Choose a PNG or JPEG' }, { status: 400 });
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return Response.json({ error: 'Choose a file under 2 MB' }, { status: 413 });
      }
      chunks.push(value);
    }
    try {
      const input = sharp(Buffer.concat(chunks), { limitInputPixels: 16000000 });
      const { format } = await input.metadata();
      if (format !== 'png' && format !== 'jpeg') throw Error();
      const bytes = await input.rotate().resize(640, 384, { fit: 'inside', withoutEnlargement: true }).png({ palette: true }).toBuffer();
      image = 'data:image/png;base64,' + bytes.toString('base64');
    } catch {
      return Response.json({ error: 'Choose a valid PNG or JPEG up to 16 megapixels' }, { status: 400 });
    }
  }
  const logos = db.from('builder_cover_logos');
  const { error } = image ? await logos.upsert({ builder_id: builder.id, image }) : await logos.delete().eq('builder_id', builder.id);
  return error ? Response.json({ error: 'Could not save cover logo' }, { status: 500 }) : Response.json({ image });
}

export { changeLogo as PUT, changeLogo as DELETE };
