'use client';
import { useRef, useState } from 'react';

export function BuilderCoverLogo({slug, initialImage}: {slug: string; initialImage: string | null}) {
  const [image, setImage] = useState(initialImage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  async function save(file: File | null) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/builders/${encodeURIComponent(slug)}/logo`, {method: file ? 'PUT' : 'DELETE', body: file});
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'Could not save cover logo');
      setImage(result.image);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save cover logo');
    } finally {
      setBusy(false);
      if (picker.current) picker.current.value = '';
    }
  }
  return <section className="max-w-xl border border-[#dcd6cc] bg-offwhite p-6">
    <h2 className="font-display text-2xl">Schedule cover logo</h2>
    <p className="my-3 text-body">{image ? 'Used on this builder’s schedule covers.' : 'This builder uses the standard schedule cover.'}</p>
    {image && <img src={image} alt="Current builder cover logo" className="my-5 max-h-28 max-w-48 object-contain" />}
    <input ref={picker} hidden type="file" accept="image/png,image/jpeg" onChange={event => { const file = event.target.files?.[0]; if (file) void save(file); }} />
    <button disabled={busy} className="bg-nearblack text-white px-4 py-2" onClick={() => picker.current?.click()}>{image ? 'Replace logo' : 'Upload logo'}</button>
    {image && <button disabled={busy} className="ml-3 border px-4 py-2" onClick={() => void save(null)}>Remove logo</button>}
    <p className="mt-3 text-body text-charcoal/60">PNG or JPEG · Up to 2 MB</p>
    {busy && <p role="status">Saving…</p>}{error && <p role="alert">{error}</p>}
  </section>;
}
