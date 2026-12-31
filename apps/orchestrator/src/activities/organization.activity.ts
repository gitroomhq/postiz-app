import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { ClippingService } from '@gitroom/nestjs-libraries/database/prisma/clipping/clipping.service';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import { OrganizationDeletionService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.deletion.service';

@Injectable()
@Activity()
export class OrganizationActivity {
  constructor(
    private _organizationDeletionService: OrganizationDeletionService,
    private _clippingService: ClippingService,
    private _paymentService: PaymentService
  ) {}

  // Returns how many workflows have to finish something first
  @ActivityMethod()
  async stopOrganizationWorkflows(organizationId: string) {
    return this._organizationDeletionService.stopWorkflows(organizationId);
  }

  @ActivityMethod()
  async deleteOrganizationErrorFiles(organizationId: string, cursor?: string) {
    return this._organizationDeletionService.deleteErrorFilesPage(
      organizationId,
      cursor
    );
  }

  @ActivityMethod()
  async deleteOrganizationClippingFiles(organizationId: string) {
    return this._clippingService.deleteOrganizationFiles(organizationId);
  }

  // Returns true once there is nothing left to overwrite
  @ActivityMethod()
  async overwriteOrganizationData(organizationId: string, keepFiles: boolean) {
    return this._organizationDeletionService.overwriteDataPage(
      organizationId,
      keepFiles
    );
  }

  @ActivityMethod()
  async removeOrganizationPaymentMethods(organizationId: string) {
    await this._paymentService.removePaymentMethods(organizationId);
    await this._organizationDeletionService.overwriteCustomerId(organizationId);
  }

  @ActivityMethod()
  async reportOrganizationDeletionIncomplete(
    organizationId: string,
    reason: string
  ) {
    return this._organizationDeletionService.reportOrganizationDeletionIncomplete(
      organizationId,
      reason
    );
  }
}
