import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

@Injectable()
export class ToolsRepository {
  constructor(private _toolsRepository: PrismaRepository<'tools'>) {}

  getOneToolById(orgId: string, toolId: string) {
    return this._toolsRepository.model.tools.findFirst({
      where: {
        orgId,
        id: toolId,
      },
    });
  }

  getAllPossibleTools(orgId: string) {
    return this._toolsRepository.model.tools.findMany({
      where: {
        orgId,
        disabledAt: null,
        status: 'COMPLETED',
      },
      select: {
        id: true,
        name: true,
      },
    });
  }

  getToolById(orgId: string, toolId: string) {
    return this._toolsRepository.model.tools.findMany({
      where: {
        orgId,
        identifier: toolId,
        disabledAt: null,
      },
    });
  }

  createTool(orgId: string, toolId: string, body: any) {
    return this._toolsRepository.model.tools.create({
      data: {
        name: body.name,
        orgId,
        identifier: toolId,
        settings: JSON.stringify(body),
      },
    });
  }

  updateStatusAndData(toolId: string, data: any) {
    return this._toolsRepository.model.tools.update({
      where: {
        id: toolId,
      },
      data: {
        status: 'COMPLETED' as const,
        additionalData: data,
      },
    });
  }
}
