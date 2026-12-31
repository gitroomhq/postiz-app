import { Injectable } from '@nestjs/common';
import { BlockedDomainsRepository } from '@gitroom/nestjs-libraries/database/prisma/blocked-domains/blocked-domains.repository';
import { BlockedDomainDto } from '@gitroom/nestjs-libraries/dtos/blocked-domains/blocked.domain.dto';

@Injectable()
export class BlockedDomainsService {
  constructor(private _blockedDomainsRepository: BlockedDomainsRepository) {}

  getBlockedDomains() {
    return this._blockedDomainsRepository.getBlockedDomains();
  }

  // a blocked domain also covers its subdomains: mail.example.com is looked up
  // as mail.example.com and example.com, never as the bare "com"
  async isBlockedDomain(domain: string) {
    const parts = (domain || '').trim().toLowerCase().split('.');
    const domains = parts
      .slice(0, -1)
      .map((_, index) => parts.slice(index).join('.'));

    if (!domains.length) {
      return false;
    }

    return !!(await this._blockedDomainsRepository.findBlockedDomain(domains));
  }

  createBlockedDomain(body: BlockedDomainDto) {
    return this._blockedDomainsRepository.createBlockedDomain(
      body.domain.trim().toLowerCase().replace(/^@/, '')
    );
  }

  deleteBlockedDomain(id: string) {
    return this._blockedDomainsRepository.deleteBlockedDomain(id);
  }
}
