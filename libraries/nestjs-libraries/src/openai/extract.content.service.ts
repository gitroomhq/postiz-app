import { Injectable } from '@nestjs/common';
import { JSDOM } from 'jsdom';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

function findDepth(element: Element) {
  let depth = 0;
  let elementer = element;
  while (elementer.parentNode) {
    depth++;
    // @ts-ignore
    elementer = elementer.parentNode;
  }
  return depth;
}


export type LinkPreview = {
  url: string;
  title: string;
  description: string;
  image: string;
};

// Open Graph card data, the same tags the networks read to build their own
// link cards; twitter: and plain <title>/<meta description> as fallbacks.
export async function fetchLinkPreview(
  url: string
): Promise<LinkPreview | null> {
  try {
    const response = await fetch(url, {
      // @ts-ignore - undici-only option; blocks SSRF to internal IPs
      dispatcher: getSsrfSafeDispatcher(),
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Postiz/1.0)' },
    });
    if (
      !response.ok ||
      !(response.headers.get('content-type') || '').includes('text/html')
    ) {
      return null;
    }

    const charset = /charset\s*=\s*"?([^\s;"]+)/i.exec(
      response.headers.get('content-type') || ''
    )?.[1];
    let decoder: TextDecoder;
    try {
      decoder = new TextDecoder(charset || 'utf-8');
    } catch (err) {
      decoder = new TextDecoder('utf-8');
    }

    // the tags live in <head>: stop reading at </head>, or after 1MB
    const reader = response.body!.getReader();
    let html = '';
    while (html.length < 1024 * 1024 && !/<\/head>/i.test(html)) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      html += decoder.decode(value, { stream: true });
    }
    await reader.cancel().catch(() => undefined);
    const headEnd = html.search(/<\/head>/i);
    const document = new JSDOM(headEnd > -1 ? html.slice(0, headEnd) : html)
      .window.document;
    const meta = (...names: string[]) => {
      for (const name of names) {
        const value = document
          .querySelector(`meta[property="${name}"], meta[name="${name}"]`)
          ?.getAttribute('content')
          ?.trim();
        if (value) {
          return value;
        }
      }
      return '';
    };

    const title =
      meta('og:title', 'twitter:title') ||
      document.querySelector('title')?.textContent?.trim() ||
      '';
    const imageTag = meta('og:image', 'og:image:url', 'twitter:image');
    const image = imageTag ? new URL(imageTag, response.url || url) : null;

    return {
      url: response.url || url,
      title,
      description: meta('og:description', 'twitter:description', 'description'),
      // the worker downloads it when publishing, so never a file: or data: url
      image:
        image && ['http:', 'https:'].includes(image.protocol)
          ? image.toString()
          : '',
    };
  } catch (err) {
    return null;
  }
}

@Injectable()
export class ExtractContentService {
  linkPreview(url: string) {
    return fetchLinkPreview(url);
  }

  async extractContent(url: string) {
    const load = await (
      await fetch(url, {
        // @ts-ignore - undici-only option; blocks SSRF to internal IPs
        dispatcher: getSsrfSafeDispatcher(),
      })
    ).text();
    const dom = new JSDOM(load);

    // only element that has a title
    const allTitles = Array.from(dom.window.document.querySelectorAll('*'))
      .filter((f) => {
        return (
          f.querySelector('h1') ||
          f.querySelector('h2') ||
          f.querySelector('h3') ||
          f.querySelector('h4') ||
          f.querySelector('h5') ||
          f.querySelector('h6')
        );
      })
      .reverse();

    const findTheOneWithMostTitles = allTitles.reduce(
      (all, current) => {
        const depth = findDepth(current);
        const calculate = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].reduce(
          (total, tag) => {
            if (current.querySelector(tag)) {
              return total + 1;
            }
            return total;
          },
          0
        );

        if (calculate > all.total) {
          return { total: calculate, depth, element: current };
        }

        if (depth > all.depth) {
          return { total: calculate, depth, element: current };
        }

        return all;
      },
      { total: 0, depth: 0, element: null as Element | null }
    );

    return findTheOneWithMostTitles?.element?.textContent
      ?.replace(/\n/g, ' ')
      .replace(/ {2,}/g, ' ');
    //
    // const allElements = Array.from(
    //   dom.window.document.querySelectorAll('*')
    // ).filter((f) => f.tagName !== 'SCRIPT');
    // const findIndex = allElements.findIndex((element) => {
    //   return (
    //     ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].indexOf(
    //       element.tagName.toLowerCase()
    //     ) > -1
    //   );
    // });
    //
    // if (!findIndex) {
    //   return false;
    // }
    //
    // return allElements
    //   .slice(findIndex)
    //   .map((element) => element.textContent)
    //   .filter((f) => {
    //     const trim = f?.trim();
    //     return (trim?.length || 0) > 0 && trim !== '\n';
    //   })
    //   .map((f) => f?.trim())
    //   .join('')
    //   .replace(/\n/g, ' ')
    //   .replace(/ {2,}/g, ' ');
  }
}
