import {
  Body,
  Controller,
  Get,
  HttpException,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization, User } from '@prisma/client';
import { BillingSubscribeDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.subscribe.dto';
import { AdminApplyCouponDto } from '@gitroom/nestjs-libraries/dtos/billing/admin.apply.coupon.dto';
import { AdminGrantCreditsDto } from '@gitroom/nestjs-libraries/dtos/billing/admin.grant.credits.dto';
import { ApiTags } from '@nestjs/swagger';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { Request } from 'express';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import { BillingSyncDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.sync.dto';
import { BillingCancelDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.cancel.dto';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import dayjs from 'dayjs';

@ApiTags('Billing')
@Controller('/billing')
export class BillingController {
  constructor(
    private _subscriptionService: SubscriptionService,
    private _notificationService: NotificationService,
    private _usersService: UsersService,
    private _paymentService: PaymentService
  ) {}

  // Billing routes are the web platform; the org's own provider (or the web
  // default when it has none) handles the action.
  private provider(org: Organization) {
    return this._paymentService.getProviderForOrganization(org.id, 'web');
  }

  private async assertNoOtherSubscribedAccount(user: User) {
    const other = await this._usersService.getUserWithActiveSubscriptionByEmail(
      user.email,
      user.id
    );
    return !!other;
  }

  @Get('/check/:id')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async checkId(
    @GetOrgFromRequest() org: Organization,
    @Param('id') body: string
  ) {
    return {
      status: await (await this.provider(org)).checkSubscription(org.id, body),
    };
  }

  @Get('/check-discount')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async checkDiscount(@GetOrgFromRequest() org: Organization) {
    const offer = await (await this.provider(org)).checkDiscount(org);
    console.log('billing_check_discount', {
      organization_id: org.id,
      offer_coupon: !!offer,
    });
    return {
      offerCoupon: !offer ? false : AuthService.signJWT({ discount: true }),
    };
  }

  @Post('/apply-discount')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async applyDiscount(@GetOrgFromRequest() org: Organization) {
    try {
      const applied = await (await this.provider(org)).applyDiscount(org);
      console.log('billing_apply_discount', {
        organization_id: org.id,
        applied: !!applied,
      });
      return { applied: !!applied };
    } catch (err) {
      console.error(
        'billing_apply_discount_failed',
        { organization_id: org.id },
        err
      );
      throw err;
    }
  }

  @Post('/finish-trial')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async finishTrial(@GetOrgFromRequest() org: Organization) {
    const provider = await this.provider(org);
    try {
      const action = await provider.finishTrial(org);
      if (action.requiresAction) {
        return { finish: false, ...action };
      }
      return { finish: true };
    } catch (err) {
      console.error('finishTrial failed', err);
      return { finish: false };
    }
  }

  @Get('/is-trial-finished')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async isTrialFinished(@GetOrgFromRequest() org: Organization) {
    return {
      finished: !org.isTrailing,
    };
  }

  @Post('/embedded')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async embedded(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: BillingSubscribeDto,
    @Req() req: Request
  ) {
    if (await this.assertNoOtherSubscribedAccount(user)) {
      return { blocked: true };
    }

    const uniqueId = req?.cookies?.track;
    return (await this.provider(org)).embedded(
      uniqueId,
      org.id,
      user.id,
      body,
      org.allowTrial
    );
  }

  @Post('/subscribe')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async subscribe(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: BillingSubscribeDto,
    @Req() req: Request
  ) {
    if (await this.assertNoOtherSubscribedAccount(user)) {
      return { blocked: true };
    }

    const uniqueId = req?.cookies?.track;
    return (await this.provider(org)).subscribe(
      uniqueId,
      org.id,
      user.id,
      body,
      org.allowTrial
    );
  }

  @Post('/sync')
  async sync(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: BillingSyncDto
  ) {
    if (await this.assertNoOtherSubscribedAccount(user)) {
      return { blocked: true };
    }
    await this._paymentService.assertCanUseProvider(org.id, body.provider);

    try {
      return await this._paymentService.syncSubscription(body.provider, org.id);
    } catch (e) {
      if (e instanceof HttpException) {
        throw e;
      }
      throw new HttpException((e as Error)?.message || 'Sync failed', 400);
    }
  }

  @Get('/portal')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async modifyPayment(@GetOrgFromRequest() org: Organization) {
    const { url } = await (await this.provider(org)).portalLink(org.id);
    return {
      portal: url,
    };
  }

  @Get('/invoices')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async getInvoices(@GetOrgFromRequest() org: Organization) {
    return (await this.provider(org)).getInvoices(org.id);
  }

  @Get('/renewal')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async getRenewal(@GetOrgFromRequest() org: Organization) {
    return (await this.provider(org)).getRenewalDate(org.id);
  }

  @Get('/')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  getCurrentBilling(@GetOrgFromRequest() org: Organization) {
    return this._paymentService.getSubscription(org.id);
  }

  @Post('/cancel')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async cancel(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: BillingCancelDto
  ) {
    console.log('billing_cancel_requested', { organization_id: org.id });
    const result = await (
      await this.provider(org)
    ).setToCancel(org.id, body.cancel);
    console.log('billing_cancel_done', {
      organization_id: org.id,
      cancel_at: result.cancel_at,
    });

    if (
      !result.unchanged &&
      result.cancel_at &&
      dayjs(result.cancel_at).isAfter(dayjs())
    ) {
      try {
        await this._notificationService.sendEmail(
          user.email,
          'Your Postiz subscription is set to cancel',
          `Your subscription is pending cancellation and will end on ${dayjs(
            result.cancel_at
          ).format(
            'D MMM, YYYY'
          )} (UTC), the end of your current billing cycle. Until then you can keep using Postiz as usual. Changed your mind? You can reactivate at any time from the <a href="${
            process.env.FRONTEND_URL
          }/billing">Billing page</a>.`
        );
      } catch (err) {}
    }

    return result;
  }

  @Post('/prorate')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async prorate(
    @GetOrgFromRequest() org: Organization,
    @Body() body: BillingSubscribeDto
  ) {
    return (await this.provider(org)).prorate(org.id, body);
  }

  @Get('/charges')
  async getCharges(
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization
  ) {
    if (!user.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }

    return (await this.provider(org)).getCharges(org.id);
  }

  @Get('/granted-credits')
  async getGrantedCredits(
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization
  ) {
    if (!user.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }

    return this._subscriptionService.getGrantedCredits(org.id);
  }

  @Get('/credits-usage')
  async getCreditsUsage(
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization,
    @Query('page') page: number
  ) {
    if (!user.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }

    const usage = await this._subscriptionService.getCreditsUsage(
      org.id,
      Math.max(Number(page) || 0, 0)
    );
    if (!usage) {
      throw new HttpException('No subscription found', 404);
    }

    return usage;
  }

  @Post('/grant-credits')
  async grantCredits(
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization,
    @Body() body: AdminGrantCreditsDto
  ) {
    if (!user.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }

    if (user.deletedAt) {
      throw new HttpException('This account is deleted', 400);
    }

    const granted = await this._subscriptionService.grantCredits(org.id, body);
    if (!granted) {
      throw new HttpException('No subscription found', 404);
    }

    return granted;
  }

  @Post('/refund-charges')
  async refundCharges(
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization,
    @Body() body: { chargeIds: string[] }
  ) {
    if (!user.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }

    return (await this.provider(org)).refundCharges(org.id, body.chargeIds);
  }

  @Post('/cancel-subscription')
  async cancelSubscription(
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization
  ) {
    if (!user.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }

    return (await this.provider(org)).cancelSubscription(org.id);
  }

  @Get('/coupon-info')
  async couponInfo(
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization
  ) {
    if (!user.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }

    return (await this.provider(org)).getCouponInfo(org.id);
  }

  @Post('/apply-coupon')
  async applyCoupon(
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization,
    @Body() body: AdminApplyCouponDto
  ) {
    if (!user.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }

    return (await this.provider(org)).applyCoupon(org.id, body);
  }

  @Post('/cancel-coupon')
  async cancelCoupon(
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization
  ) {
    if (!user.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }

    return (await this.provider(org)).cancelCoupon(org.id);
  }

  @Get('/chatbase-refund/preview')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async chatbaseRefundPreview(@GetOrgFromRequest() org: Organization) {
    console.log('billing_chat_refund_preview_requested', {
      organization_id: org.id,
    });
    const preview = await (
      await this.provider(org)
    ).chatbaseRefundPreview(org.id);
    console.log('billing_chat_refund_preview', {
      organization_id: org.id,
      eligible: preview.eligible,
      reason: preview.reason,
      charge_id: preview.chargeId,
      amount: preview.amount,
    });
    return preview;
  }

  @Post('/chatbase-refund')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async chatbaseRefund(
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization
  ) {
    console.log('billing_chat_refund_requested', { organization_id: org.id });
    const refund = await (await this.provider(org)).chatbaseRefund(org.id);
    console.log('billing_chat_refund_done', {
      organization_id: org.id,
      refunded: refund.refunded,
      reason: refund.reason,
      amount: refund.amount,
    });

    if (refund.refunded) {
      await this._notificationService.sendEmail(
        process.env.EMAIL_FROM_ADDRESS,
        'Refund issued from Chatbase',
        `Organization ${org.name} received a refund of ${refund.amount} ${refund.currency} and their subscription was cancelled`,
        user.email
      );
    }

    return refund;
  }

  @Post('/add-subscription')
  async addSubscription(
    @Body() body: { subscription: string },
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization
  ) {
    if (!user.isSuperAdmin) {
      throw new Error('Unauthorized');
    }

    if (user.deletedAt) {
      throw new HttpException('This account is deleted', 400);
    }

    await this._subscriptionService.addSubscription(
      org.id,
      user.id,
      body.subscription,
      this._paymentService.getDefaultProviderName('web')
    );
  }
}
