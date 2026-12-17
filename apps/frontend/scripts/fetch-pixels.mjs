import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The ads pixels are served from our own domain (/f.js, /x.js, /l.js),
// adblockers block the platforms' CDNs. Downloaded like g.js, on install (for
// dev) and before each build (the build is where the NEXT_PUBLIC_* ids are
// always set), so they stay on the platform's latest version. A pixel is only
// downloaded when its id is set, and its component loads it from the CDN when
// the file isn't there.
const pixels = [
  {
    name: 'facebook',
    env: 'NEXT_PUBLIC_FACEBOOK_PIXEL',
    url: 'https://connect.facebook.net/en_US/fbevents.js',
    file: 'f.js',
    marker: 'fbq',
  },
  {
    name: 'x',
    env: 'NEXT_PUBLIC_X_PIXEL',
    url: 'https://static.ads-twitter.com/uwt.js',
    file: 'x.js',
    marker: 'twq',
  },
  {
    name: 'linkedin',
    env: 'NEXT_PUBLIC_LINKEDIN_PIXEL',
    url: 'https://snap.licdn.com/li.lms-analytics/insight.min.js',
    file: 'l.js',
    marker: 'lintrk',
  },
];

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(__dirname, '..', '..', '..', '.env');

if (pixels.some((p) => !process.env[p.env]) && existsSync(envPath)) {
  const content = await readFile(envPath, 'utf8');
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

for (const { name, env, url, file, marker } of pixels) {
  if (!process.env[env]) {
    console.log(`[fetch-pixels] ${env} not set, skipping ${name}`);
    continue;
  }

  const outPath = resolve(__dirname, '..', 'public', file);
  try {
    console.log(`[fetch-pixels] fetching ${url}`);
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      console.warn(`[fetch-pixels] non-OK response ${res.status}, skipping`);
      continue;
    }
    const body = await res.text();
    // a CDN error page or an empty answer is not the pixel
    if (body.length < 10000 || !body.includes(marker)) {
      console.warn(
        `[fetch-pixels] unexpected body (${body.length} bytes), skipping`
      );
      continue;
    }
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, body, 'utf8');
    console.log(`[fetch-pixels] wrote ${outPath} (${body.length} bytes)`);
  } catch (err) {
    console.warn(`[fetch-pixels] failed: ${err?.message || err}, skipping`);
  }
}
