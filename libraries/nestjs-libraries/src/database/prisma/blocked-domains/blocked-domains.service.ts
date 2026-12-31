import { Injectable } from '@nestjs/common';
import { BlockedDomainsRepository } from '@gitroom/nestjs-libraries/database/prisma/blocked-domains/blocked-domains.repository';
import { BlockedDomainDto } from '@gitroom/nestjs-libraries/dtos/blocked-domains/blocked.domain.dto';

@Injectable()
export class BlockedDomainsService {
  // asked on every signed-in request, so the table is read once a minute
  private _listed: { domains: Set<string>; until: number } | undefined;

  constructor(private _blockedDomainsRepository: BlockedDomainsRepository) {}

  getBlockedDomains() {
    return this._blockedDomainsRepository.getBlockedDomains();
  }

  private async listedDomains() {
    if (!this._listed || this._listed.until < Date.now()) {
      this._listed = {
        domains: new Set([
          ...(process.env.BLOCKED_EMAIL_DOMAINS || '')
            .split(',')
            .map((p) => p.trim().toLowerCase())
            .filter(Boolean),
          ...(await this.getBlockedDomains()).map((p) => p.domain),
        ]),
        until: Date.now() + 60 * 1000,
      };
    }

    return this._listed.domains;
  }

  // BLOCKED_EMAIL_DOMAINS and the super admins' list (/admin/blocked-domains).
  // A listed domain also covers its subdomains: mail.example.com is looked up
  // as mail.example.com, example.com and com
  async isBlockedDomain(domain: string) {
    const parts = (domain || '').trim().toLowerCase().split('.');
    const listed = await this.listedDomains();
    return parts.some((_, index) => listed.has(parts.slice(index).join('.')));
  }

  async createBlockedDomain(body: BlockedDomainDto) {
    const created = await this._blockedDomainsRepository.createBlockedDomain(
      body.domain.trim().toLowerCase().replace(/^@/, '')
    );
    this._listed = undefined;
    return created;
  }

  async deleteBlockedDomain(id: string) {
    const deleted = await this._blockedDomainsRepository.deleteBlockedDomain(
      id
    );
    this._listed = undefined;
    return deleted;
  }
}
