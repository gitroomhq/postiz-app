import { Dub } from '@gitroom/nestjs-libraries/short-linking/providers/dub';
import { Empty } from '@gitroom/nestjs-libraries/short-linking/providers/empty';
import { ShortLinking } from '@gitroom/nestjs-libraries/short-linking/short-linking.interface';
import { Injectable } from '@nestjs/common';
import { ShortIo } from './providers/short.io';
import { Kutt } from './providers/kutt';
import { LinkDrip } from './providers/linkdrip';
import { uniq } from 'lodash';
import striptags from 'striptags';
import { schemeUrl } from '@gitroom/helpers/utils/strip.links';

const getProvider = (): ShortLinking => {
  if (process.env.DUB_TOKEN) {
    return new Dub();
  }

  if (process.env.SHORT_IO_SECRET_KEY) {
    return new ShortIo();
  }

  if (process.env.KUTT_API_KEY) {
    return new Kutt();
  }

  if (process.env.LINK_DRIP_API_KEY) {
    return new LinkDrip();
  }

  return new Empty();
};

// the pictures inside an HTML post body have to stay on the media library, a
// short link instead of their source breaks them
const imageSources = (text: string) =>
  new Set(
    [...text.matchAll(/<img\b[^>]*\ssrc="([^"]*)"/gi)].map((match) => match[1])
  );

// a link with non-Latin letters (he.wikipedia.org/wiki/שלום) goes to the
// provider percent-encoded, the way a browser sends it
const toAsciiUrl = (url: string) =>
  url.replace(/[^\x00-\x7F]+/g, (letters) => encodeURIComponent(letters));

@Injectable()
export class ShortLinkService {
  static provider = getProvider();

  askShortLinkedin(messages: string[]): boolean {
    if (ShortLinkService.provider.shortLinkDomain === 'empty') {
      return false;
    }

    const mergeMessages = messages.join(' ');
    const urlRegex = new RegExp(`(${schemeUrl.source})`, 'gmu');
    const urls = mergeMessages.match(urlRegex);
    if (!urls) {
      // No URLs found, return the original text
      return false;
    }

    const sources = imageSources(mergeMessages);
    return urls.some(
      (url) =>
        !sources.has(url) &&
        url.indexOf(ShortLinkService.provider.shortLinkDomain) === -1
    );
  }

  async convertTextToShortLinks(id: string, messagesList: string[]) {
    if (ShortLinkService.provider.shortLinkDomain === 'empty') {
      return messagesList;
    }

    const messages = messagesList.map((text) => {
      return text
        .replace(/&amp;/g, '&')
        .replace(/&quest;/g, '?')
        .replace(/&num;/g, '#');
    });

    const urlRegex = new RegExp(`(${schemeUrl.source})`, 'gmu');
    return Promise.all(
      messages.map(async (text) => {
        const urls = uniq(text.match(urlRegex));
        if (!urls) {
          // No URLs found, return the original text
          return text;
        }

        const replacementMap: Record<string, string> = {};
        const sources = imageSources(text);

        // Process each URL asynchronously
        await Promise.all(
          urls.map(async (url) => {
            if (
              !sources.has(url) &&
              url.indexOf(ShortLinkService.provider.shortLinkDomain) === -1
            ) {
              // a failed provider call keeps the original URL instead of "undefined"
              try {
                replacementMap[url] =
                  (await ShortLinkService.provider.convertLinkToShortLink(
                    id,
                    toAsciiUrl(url)
                  )) || url;
              } catch (e) {
                console.error('Short link failed:', e);
                replacementMap[url] = url;
              }
            } else {
              replacementMap[url] = url; // Keep the original URL if it matches the prefix
            }
          })
        );

        // Replace the URLs in the text with their replacements
        return text.replace(urlRegex, (url) => replacementMap[url]);
      })
    );
  }

  async convertShortLinksToLinks(messages: string[]) {
    if (ShortLinkService.provider.shortLinkDomain === 'empty') {
      return messages;
    }

    const urlRegex = /https?:\/\/[^\s/$.?#].[^\s]*/g;
    return Promise.all(
      messages.map(async (text) => {
        const urls = text.match(urlRegex);
        if (!urls) {
          // No URLs found, return the original text
          return text;
        }

        const replacementMap: Record<string, string> = {};

        // Process each URL asynchronously
        await Promise.all(
          urls.map(async (url) => {
            if (url.indexOf(ShortLinkService.provider.shortLinkDomain) > -1) {
              replacementMap[url] =
                await ShortLinkService.provider.convertShortLinkToLink(url);
            } else {
              replacementMap[url] = url; // Keep the original URL if it matches the prefix
            }
          })
        );

        // Replace the URLs in the text with their replacements
        return text.replace(urlRegex, (url) => replacementMap[url]);
      })
    );
  }

  async getStatistics(messages: string[]) {
    if (ShortLinkService.provider.shortLinkDomain === 'empty') {
      return [];
    }

    const mergeMessages = messages.join(' ');
    const regex = new RegExp(
      `https?://${ShortLinkService.provider.shortLinkDomain.replace(
        '.',
        '\\.'
      )}/[^\\s]*`,
      'g'
    );
    const urls = striptags(mergeMessages).match(regex);
    if (!urls) {
      // No URLs found, return the original text
      return [];
    }

    return ShortLinkService.provider.linksStatistics(urls);
  }

  async getAllLinks(id: string) {
    if (ShortLinkService.provider.shortLinkDomain === 'empty') {
      return [];
    }

    return ShortLinkService.provider.getAllLinksStatistics(id, 1);
  }
}
