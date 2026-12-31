import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

@Injectable()
export class BlockedDomainsRepository {
  constructor(
    private _blockedEmailDomain: PrismaRepository<'blockedEmailDomain'>
  ) {}

  getBlockedDomains() {
    return this._blockedEmailDomain.model.blockedEmailDomain.findMany({
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  findBlockedDomain(domains: string[]) {
    return this._blockedEmailDomain.model.blockedEmailDomain.findFirst({
      where: {
        domain: {
          in: domains,
        },
      },
      select: {
        id: true,
      },
    });
  }

  createBlockedDomain(domain: string) {
    return this._blockedEmailDomain.model.blockedEmailDomain.upsert({
      where: {
        domain,
      },
      create: {
        domain,
      },
      update: {},
    });
  }

  deleteBlockedDomain(id: string) {
    return this._blockedEmailDomain.model.blockedEmailDomain.deleteMany({
      where: {
        id,
      },
    });
  }
}
