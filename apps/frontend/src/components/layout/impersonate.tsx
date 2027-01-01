import { Input } from '@gitroom/react/form/input';
import clsx from 'clsx';
import { ChangeEventHandler, FC, useCallback, useMemo, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { Select } from '@gitroom/react/form/select';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { setCookie } from '@gitroom/frontend/components/layout/layout.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { Button } from '@gitroom/react/form/button';
import { Checkbox } from '@gitroom/react/form/checkbox';
import { ImportDebugPostModal } from '@gitroom/frontend/components/launches/import-debug-post.modal';
import { useForm, FormProvider } from 'react-hook-form';
import { classValidatorResolver } from '@hookform/resolvers/class-validator';
import { AdminAddTeamMemberDto } from '@gitroom/nestjs-libraries/dtos/settings/admin.add.team.member.dto';
import { isEmail } from 'class-validator';

interface Charge {
  id: string;
  amount: number;
  currency: string;
  created: number;
  status: string;
  refunded: boolean;
  amount_refunded: number;
  disputed: boolean;
  description: string | null;
  receipt_url: string | null;
  invoice_pdf: string | null;
}

const useCharges = () => {
  const fetch = useFetch();
  // loaded again on every open, the credit may have been changed in Stripe
  return useSWR<{ charges: Charge[]; credit: number }>('/billing/charges', async () => {
    return (await fetch('/billing/charges')).json();
  }, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
  });
};

interface CouponInfo {
  tier: string | null;
  period: string | null;
  isLifetime: boolean;
  monthlyPrice: number;
  planPrice: number;
  nextPayment: number | null;
  coupons: {
    type: string;
    value: number;
    duration: string;
    durationInMonths: number | null;
    remainingMonths: number | null;
  }[];
  supported: boolean;
}

const useCouponInfo = () => {
  const fetch = useFetch();
  return useSWR<CouponInfo>('/billing/coupon-info', async () => {
    return (await fetch('/billing/coupon-info')).json();
  }, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
  });
};

const ApplyCouponModal: FC<{ close: () => void }> = ({ close }) => {
  const fetch = useFetch();
  const t = useT();
  const toast = useToaster();
  const { data: info, mutate } = useCouponInfo();
  const [type, setType] = useState('percentage');
  const [value, setValue] = useState('');
  const [months, setMonths] = useState('1');
  const [error, setError] = useState('');
  const [applying, setApplying] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const handleCancelCoupon = useCallback(async () => {
    if (
      !(await deleteDialog(
        t(
          'cancel_coupon_confirm',
          'Are you sure you want to cancel this coupon? The user will pay the full price from the next billing cycle.'
        ),
        t('yes_cancel_coupon', 'Yes, cancel coupon'),
        t('cancel_coupon_title', 'Cancel Coupon?'),
        t('no_go_back', 'No, go back')
      ))
    ) {
      return;
    }
    setCancelling(true);
    try {
      const response = await fetch('/billing/cancel-coupon', {
        method: 'POST',
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.cancelled) {
        toast.show(
          json.reason ||
            t('cancel_coupon_failed', 'Could not cancel the coupon'),
          'warning'
        );
        return;
      }
      toast.show(t('cancel_coupon_success', 'Coupon cancelled'));
      await mutate();
    } finally {
      setCancelling(false);
    }
  }, []);

  const handleApply = useCallback(async () => {
    if (!info) {
      return;
    }
    const numberValue = Number(value);
    const numberMonths = Number(months);
    if (
      type === 'percentage' &&
      (!numberValue || numberValue < 1 || numberValue > 100)
    ) {
      setError(
        t(
          'apply_coupon_invalid_percentage',
          'Invalid percentage: enter a value between 1 and 100'
        )
      );
      return;
    }
    if (
      type === 'amount' &&
      (!numberValue || numberValue < 1 || numberValue > info.monthlyPrice)
    ) {
      setError(
        `${t(
          'apply_coupon_invalid_amount',
          "Invalid amount: enter a value between 1 and the plan's monthly payment:"
        )} ${info.monthlyPrice}`
      );
      return;
    }
    if (
      !numberMonths ||
      !Number.isInteger(numberMonths) ||
      numberMonths < 1 ||
      numberMonths > 12
    ) {
      setError(
        t(
          'apply_coupon_invalid_months',
          'Invalid months: enter a whole number between 1 and 12'
        )
      );
      return;
    }
    setError('');
    setApplying(true);
    try {
      const response = await fetch('/billing/apply-coupon', {
        method: 'POST',
        body: JSON.stringify({
          type,
          value: numberValue,
          months: numberMonths,
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.applied) {
        toast.show(
          json.reason ||
            t('apply_coupon_failed', 'Could not apply the coupon'),
          'warning'
        );
        return;
      }
      toast.show(t('apply_coupon_success', 'Coupon applied'));
      setValue('');
      setMonths('1');
      await mutate();
    } finally {
      setApplying(false);
    }
  }, [info, type, value, months]);

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="text-newTextColor/60 text-[13px]">
        {t(
          'apply_coupon_subtitle',
          "The coupon applied here is simply a deduction from the user's next billing cycle(s) — one or more, depending on how many months you choose to apply it for. It is NOT a refund; we use Stripe's built-in coupon mechanism and that's how it works."
        )}
      </div>
      {!info ? (
        <div className="text-center py-[20px] text-newTextColor/60">
          {t('loading', 'Loading...')}
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-[4px] text-[14px]">
            <div>
              {t('apply_coupon_plan', 'Plan:')} {info.tier || 'FREE'}
              {!!info.tier && ` - $${info.planPrice}`}
            </div>
            <div>
              {t('apply_coupon_period', 'Period:')}{' '}
              {info.period === 'MONTHLY'
                ? t('monthly', 'Monthly')
                : info.period === 'YEARLY'
                ? t('annual', 'Annual')
                : '-'}
            </div>
            <div>
              {t('apply_coupon_lifetime', 'Lifetime deal:')}{' '}
              {info.isLifetime ? t('yes', 'Yes') : t('no', 'No')}
            </div>
            <div>
              {t('apply_coupon_applied', 'Applied coupons:')}{' '}
              {!info.coupons.length && t('none', 'None')}
            </div>
            {info.coupons.map((coupon, index) => (
              <div key={index} className="ps-[10px] flex items-center gap-[10px]">
                <div>
                  -{' '}
                  {coupon.type === 'percentage'
                    ? `${coupon.value}%`
                    : `$${coupon.value}`}{' '}
                  {t('apply_coupon_off', 'off,')}{' '}
                  {coupon.duration === 'repeating'
                    ? `${coupon.durationInMonths} ${t(
                        'apply_coupon_months_total',
                        'month(s) total,'
                      )} ${coupon.remainingMonths} ${t(
                        'apply_coupon_months_left',
                        'month(s) left'
                      )}`
                    : coupon.duration === 'forever'
                    ? t('apply_coupon_forever', 'forever')
                    : t('apply_coupon_once', 'next billing cycle only')}
                </div>
                <Button
                  onClick={handleCancelCoupon}
                  loading={cancelling}
                  className="!bg-red-700 rounded-[4px] !h-[24px] !px-[10px] text-[12px]"
                >
                  {t('cancel', 'Cancel')}
                </Button>
              </div>
            ))}
            <div>
              {t('apply_coupon_next_payment', 'Next Payment:')}{' '}
              {info.nextPayment !== null ? `$${info.nextPayment}` : '-'}
            </div>
          </div>
          {info.supported ? (
            <div className="grid grid-cols-3 gap-[12px]">
              <Select
                label={t('apply_coupon_type', 'Coupon type')}
                name="couponType"
                disableForm={true}
                hideErrors={true}
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                <option value="percentage">
                  {t('apply_coupon_percentage', 'Percentage')}
                </option>
                <option value="amount">
                  {t('apply_coupon_fixed_amount', 'Fixed dollar amount')}
                </option>
              </Select>
              <Input
                label={t('apply_coupon_value', 'Value')}
                name="couponValue"
                type="number"
                disableForm={true}
                removeError={true}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
              <Input
                label={t('apply_coupon_months', 'Months')}
                name="couponMonths"
                type="number"
                disableForm={true}
                removeError={true}
                value={months}
                onChange={(e) => setMonths(e.target.value)}
              />
            </div>
          ) : (
            <div className="text-newTextColor/60 text-[13px]">
              {t(
                'apply_coupon_not_supported',
                "We currently don't support applying a coupon for users either under an annual plan, with a lifetime deal or with another active coupon."
              )}
            </div>
          )}
          {!!error && <div className="text-red-400 text-[12px]">{error}</div>}
          <div className="flex gap-[12px] justify-end">
            <Button onClick={close} className="rounded-[4px]">
              {t('close', 'Close')}
            </Button>
            {info.supported && (
              <Button
                onClick={handleApply}
                loading={applying}
                className="!bg-blue-700 rounded-[4px]"
              >
                {t('apply', 'Apply')}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
};

const ChargesModal: FC<{ close: () => void }> = ({ close }) => {
  const fetch = useFetch();
  const t = useT();
  const { openModal } = useModals();
  const { data, mutate } = useCharges();
  const charges = data?.charges;
  const toast = useToaster();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [refunding, setRefunding] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const toggleCharge = useCallback((chargeId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(chargeId)) {
        next.delete(chargeId);
      } else {
        next.add(chargeId);
      }
      return next;
    });
  }, []);

  const handleApplyCoupon = useCallback(() => {
    close();
    openModal({
      title: t('apply_coupon', 'Apply Coupon'),
      maxSize: 600,
      children: (closeCoupon) => <ApplyCouponModal close={closeCoupon} />,
    });
  }, []);

  const handleRefund = useCallback(async () => {
    if (!selected.size) return;
    if (
      !(await deleteDialog(
        t(
          'refund_selected_confirm',
          `Are you sure you want to refund ${selected.size} charge(s)? This cannot be undone.`
        ),
        t('yes_refund', 'Yes, refund'),
        t('confirm_refund', 'Confirm Refund'),
        t('no_cancel', 'No, cancel')
      ))
    ) {
      return;
    }
    setRefunding(true);
    try {
      const response = await fetch('/billing/refund-charges', {
        method: 'POST',
        body: JSON.stringify({ chargeIds: Array.from(selected) }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || json.failed?.length) {
        toast.show(
          json.reason ||
            t('refund_charges_failed', 'Could not refund the selected charges'),
          'warning'
        );
      }
      setSelected(new Set());
      await mutate();
    } finally {
      setRefunding(false);
    }
  }, [selected]);

  const handleCancel = useCallback(async () => {
    if (
      !(await deleteDialog(
        t(
          'cancel_subscription_confirm',
          'This will immediately cancel the subscription. The user will be downgraded to the FREE plan. This cannot be undone.'
        ),
        t('yes_cancel_subscription', 'Yes, cancel subscription'),
        t('cancel_subscription_title', 'Cancel Subscription?'),
        t('no_go_back', 'No, go back')
      ))
    ) {
      return;
    }
    setCancelling(true);
    try {
      await fetch('/billing/cancel-subscription', {
        method: 'POST',
      });
      close();
      window.location.reload();
    } catch {
      setCancelling(false);
    }
  }, []);

  return (
    <div className="flex flex-col gap-[16px] min-w-[500px]">
      {typeof data?.credit === 'number' && (
        <div
          className={clsx(
            'rounded-[8px] border px-[12px] py-[10px] text-[14px] max-w-[600px]',
            data.credit
              ? 'border-[#FFAC30]/30 bg-[#FFAC30]/10'
              : 'border-newTableBorder'
          )}
        >
          <div className="font-[600]">
            {t('account_credit', 'Account credit')}: $
            {(data.credit / 100).toFixed(2)}
          </div>
          {!!data.credit && (
            <div>
              {t(
                'account_credit_refund_notice',
                "A refund doesn't remove this credit. If you refund the payment it came from, remove the credit in Stripe too, or the customer gets the money twice."
              )}
            </div>
          )}
        </div>
      )}
      <div className="max-h-[400px] overflow-y-auto">
        {!charges?.length ? (
          <div className="text-center py-[20px] text-newTextColor/60">
            {t('no_charges', 'No charges found')}
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="text-left border-b border-newTableBorder">
                <th className="p-[8px] w-[40px]" />
                <th className="p-[8px]">{t('date', 'Date')}</th>
                <th className="p-[8px]">{t('amount', 'Amount')}</th>
                <th className="p-[8px]">{t('status', 'Status')}</th>
                <th className="p-[8px] w-[50px]" />
              </tr>
            </thead>
            <tbody>
              {charges.map((charge) => (
                <tr
                  key={charge.id}
                  className="border-b border-newTableBorder hover:bg-tableBorder cursor-pointer"
                  onClick={() =>
                    charge.disputed
                      ? toast.show(
                          t(
                            'charge_disputed_no_refund',
                            'This charge was disputed and thus cannot be refunded'
                          ),
                          'warning'
                        )
                      : !charge.refunded && toggleCharge(charge.id)
                  }
                >
                  <td className="p-[8px]">
                    <div
                      className={`w-[20px] h-[20px] rounded-[4px] border-2 flex items-center justify-center ${
                        charge.refunded || charge.disputed
                          ? 'border-newTextColor/20 opacity-40'
                          : selected.has(charge.id)
                          ? 'bg-forth border-forth'
                          : 'border-newTextColor/40'
                      }`}
                    >
                      {(selected.has(charge.id) || charge.refunded) && (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 24 24"
                          width="14"
                          height="14"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                    </div>
                  </td>
                  <td className="p-[8px]">
                    {new Date(charge.created * 1000).toLocaleDateString()}
                  </td>
                  <td className="p-[8px]">
                    ${(charge.amount / 100).toFixed(2)}{' '}
                    {charge.currency.toUpperCase()}
                  </td>
                  <td className="p-[8px]">
                    {charge.refunded ? (
                      <span className="text-red-400">
                        {t('refunded', 'Refunded')}
                      </span>
                    ) : charge.disputed ? (
                      <span className="text-red-400">
                        {t('disputed', 'Disputed')}
                      </span>
                    ) : (
                      <span className="text-green-400">
                        {t('paid', 'Paid')}
                      </span>
                    )}
                  </td>
                  <td className="p-[8px]">
                    {(charge.invoice_pdf || charge.receipt_url) && (
                      <a
                        href={charge.invoice_pdf || charge.receipt_url!}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center justify-center w-[28px] h-[28px] rounded-[4px] hover:bg-tableBorder transition-colors"
                        title={charge.invoice_pdf ? t('download_invoice', 'Download Invoice') : t('view_receipt', 'View Receipt')}
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 24 24"
                          width="16"
                          height="16"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="7 10 12 15 17 10" />
                          <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="flex gap-[12px] justify-end">
        <Button
          onClick={handleApplyCoupon}
          className="!bg-blue-700 rounded-[4px]"
        >
          {t('apply_coupon', 'Apply Coupon')}
        </Button>
        <Button
          onClick={handleRefund}
          loading={refunding}
          disabled={!selected.size}
          className="rounded-[4px]"
        >
          {t('refund_selected', 'Refund Selected')}
          {selected.size > 0 && ` (${selected.size})`}
        </Button>
        <Button
          onClick={handleCancel}
          loading={cancelling}
          className="!bg-red-700 rounded-[4px]"
        >
          {t('cancel_subscription', 'Cancel Subscription')}
        </Button>
      </div>
    </div>
  );
};

const ManageBilling = () => {
  const { openModal } = useModals();
  const t = useT();

  const handleClick = useCallback(() => {
    openModal({
      title: t('manage_billing', 'Manage Billing'),
      children: (close) => <ChargesModal close={close} />,
    });
  }, []);

  return (
    <div
      className="px-[10px] rounded-[4px] bg-red-700 text-white cursor-pointer whitespace-nowrap"
      onClick={handleClick}
    >
      {t('manage_billing', 'Manage Billing')}
    </div>
  );
};

const ImpersonatedUser = () => {
  const { openModal, closeAll } = useModals();
  const user = useUser();
  const t = useT();
  const fetch = useFetch();
  const toast = useToaster();

  const sendDeletionLink = useCallback(async () => {
    if (
      !(await deleteDialog(
        t(
          'send_deletion_link_confirm',
          'Confirming sends the user a deletion link to their email address. The link is valid for 24 hours.'
        ),
        t('yes_send_deletion_link', 'Yes, send deletion link'),
        t('are_you_sure', 'Are you sure?'),
        t('no_go_back', 'No, go back')
      ))
    ) {
      return;
    }

    const response = await fetch('/user/impersonate/send-deletion-link', {
      method: 'POST',
      body: JSON.stringify({ id: user?.id }),
    });

    if (response.status !== 200 && response.status !== 201) {
      const { message } = await response.json().catch(() => ({
        message: '',
      }));
      toast.show(
        message ||
          t('could_not_send_deletion_link', 'Could not send the deletion link'),
        'warning'
      );
      return;
    }

    closeAll();
    toast.show(
      t('deletion_link_sent', 'Deletion link sent to {{email}}', {
        email: user?.email,
        interpolation: { escapeValue: false },
      })
    );
  }, [user]);

  const handleClick = useCallback(() => {
    openModal({
      title: t('impersonated_user', 'Impersonated User'),
      children: () => (
        <div className="flex flex-col gap-[8px]">
          {[
            [t('user_id', 'User ID'), user?.id],
            [t('name', 'Name'), user?.name],
            [t('email', 'Email'), user?.email],
            [t('organization', 'Organization'), user?.orgName],
            [t('role', 'Role'), user?.role],
            [t('plan', 'Plan'), user?.tier?.current],
            [
              t('auth_method', 'Auth Method'),
              user?.providerName === 'LOCAL' ? 'PASSWORD' : user?.providerName,
            ],
          ].map(([label, value]) => (
            <div key={label} className="flex gap-[8px]">
              <div className="w-[120px] shrink-0">{label}</div>
              <div className="break-all">{value || '-'}</div>
            </div>
          ))}
          <div className="flex justify-center mt-[8px]">
            <div
              {...(!isEmail(user?.email || '')
                ? {
                    'data-tooltip-id': 'tooltip',
                    'data-tooltip-content': t(
                      'no_email_for_deletion_link',
                      'This user has no email address to send the deletion link to'
                    ),
                  }
                : {})}
            >
              <Button
                onClick={sendDeletionLink}
                disabled={!isEmail(user?.email || '')}
                className="!bg-red-700 rounded-[4px]"
              >
                {t('send_deletion_link', 'Send Deletion Link')}
              </Button>
            </div>
          </div>
        </div>
      ),
    });
  }, [user, sendDeletionLink]);

  return (
    <div className="whitespace-nowrap">
      {t('impersonating', 'Impersonating:')}{' '}
      <span
        className="underline cursor-pointer max-w-[250px] inline-block truncate align-bottom"
        onClick={handleClick}
      >
        {user?.email || user?.id}
      </span>
      {!!user?.deletedAt && (
        <span className="ms-[8px] px-[8px] rounded-[4px] bg-red-500 text-white">
          {t('deleted', 'deleted')}
        </span>
      )}
    </div>
  );
};

export const Subscription = () => {
  const fetch = useFetch();
  const t = useT();

  const addSubscription: ChangeEventHandler<HTMLSelectElement> = useCallback(
    async (e) => {
      const value = e.target.value;
      if (
        await deleteDialog(
          'Are you sure you want to add a user subscription?',
          'Add'
        )
      ) {
        await fetch('/billing/add-subscription', {
          method: 'POST',
          body: JSON.stringify({
            subscription: value,
          }),
        });
        window.location.reload();
      }
    },
    []
  );
  return (
    <Select
      onChange={addSubscription}
      hideErrors={true}
      disableForm={true}
      name="sub"
      label=""
      value=""
    >
      <option>
        {t('add_free_subscription', '-- ADD FREE SUBSCRIPTION --')}
      </option>
      {Object.keys(pricing)
        .filter((f) => !f.includes('FREE'))
        .map((key) => (
          <option key={key} value={key}>
            {key}
          </option>
        ))}
    </Select>
  );
};
const colorOptions = [
  { value: 'INFO', label: 'Info (Blue)', className: 'bg-blue-600' },
  { value: 'WARNING', label: 'Warning (Amber)', className: 'bg-amber-600' },
  { value: 'ERROR', label: 'Error (Red)', className: 'bg-red-600' },
];

const AddAnnouncementModal: FC<{ close: () => void }> = ({ close }) => {
  const fetch = useFetch();
  const { mutate } = useSWRConfig();
  const t = useT();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('INFO');
  const [saving, setSaving] = useState(false);

  const handleSubmit = useCallback(async () => {
    if (!title.trim() || !description.trim()) return;
    setSaving(true);
    try {
      await fetch('/announcements', {
        method: 'POST',
        body: JSON.stringify({ title, description, color }),
      });
      await mutate('/announcements');
      close();
    } finally {
      setSaving(false);
    }
  }, [title, description, color]);

  return (
    <div className="flex flex-col gap-[16px] min-w-[500px]">
      <Input
        label={t('announcement_title', 'Title')}
        name="title"
        disableForm={true}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={t('announcement_title_placeholder', 'Announcement title')}
      />
      <div className="flex flex-col gap-[6px]">
        <label className="text-[14px]">
          {t('announcement_description', 'Description')}
        </label>
        <textarea
          className="bg-input border border-tableBorder rounded-[8px] p-[10px] text-newTextColor min-h-[120px] outline-none resize-y"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t(
            'announcement_description_placeholder',
            'Announcement description'
          )}
        />
      </div>
      <div className="flex flex-col gap-[6px]">
        <label className="text-[14px]">
          {t('announcement_color', 'Color')}
        </label>
        <div className="flex gap-[8px]">
          {colorOptions.map((opt) => (
            <div
              key={opt.value}
              onClick={() => setColor(opt.value)}
              className={`flex-1 text-center py-[8px] rounded-[8px] text-white text-[13px] cursor-pointer transition-opacity ${opt.className} ${
                color === opt.value ? 'opacity-100 ring-2 ring-white' : 'opacity-40'
              }`}
            >
              {opt.label}
            </div>
          ))}
        </div>
      </div>
      <div className="flex justify-end">
        <Button
          onClick={handleSubmit}
          loading={saving}
          disabled={!title.trim() || !description.trim()}
          className="rounded-[4px]"
        >
          {t('create_announcement', 'Create Announcement')}
        </Button>
      </div>
    </div>
  );
};

const AddAnnouncement = () => {
  const { openModal } = useModals();
  const t = useT();

  const handleClick = useCallback(() => {
    openModal({
      title: t('add_announcement', 'Add Announcement'),
      children: (close) => <AddAnnouncementModal close={close} />,
    });
  }, []);

  return (
    <div
      className="px-[10px] rounded-[4px] bg-green-700 text-white cursor-pointer whitespace-nowrap"
      onClick={handleClick}
    >
      {t('add_announcement', 'Add Announcement')}
    </div>
  );
};

const AddTeamMemberModal: FC<{ close: () => void }> = ({ close }) => {
  const fetch = useFetch();
  const toast = useToaster();
  const t = useT();
  const [saving, setSaving] = useState(false);
  const resolver = useMemo(() => {
    return classValidatorResolver(AdminAddTeamMemberDto);
  }, []);
  const form = useForm({
    values: {
      email: '',
      role: '',
    },
    resolver,
    mode: 'onChange',
  });

  const submit = useCallback(
    async (values: { email: string; role: string }) => {
      setSaving(true);
      try {
        const response = await fetch('/settings/team/add', {
          method: 'POST',
          body: JSON.stringify(values),
        });
        if (!response.ok) {
          toast.show(
            (await response.json()).message ||
              t('could_not_add_member', 'Could not add the member'),
            'warning'
          );
          return;
        }
        toast.show(t('member_added', 'Member added'));
        close();
      } finally {
        setSaving(false);
      }
    },
    []
  );

  return (
    <FormProvider {...form}>
      <form onSubmit={form.handleSubmit(submit)}>
        <div className="flex flex-col gap-[10px] min-w-[400px]">
          <Input
            label="Email"
            placeholder={t('enter_email', 'Enter email')}
            name="email"
          />
          <Select label="Role" name="role">
            <option value="">{t('select_role', 'Select Role')}</option>
            <option value="USER">{t('user', 'User')}</option>
            <option value="ADMIN">{t('admin', 'Admin')}</option>
          </Select>
          <Button type="submit" loading={saving} className="rounded-[4px]">
            {t('add_team_member', 'Add Team Member')}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
};

const AddTeamMember = () => {
  const { openModal } = useModals();
  const t = useT();

  const handleClick = useCallback(() => {
    openModal({
      title: t('add_team_member', 'Add Team Member'),
      children: (close) => <AddTeamMemberModal close={close} />,
    });
  }, []);

  return (
    <div
      className="px-[10px] rounded-[4px] bg-teal-700 text-white cursor-pointer whitespace-nowrap"
      onClick={handleClick}
    >
      {t('add_team_member', 'Add Team Member')}
    </div>
  );
};

const useImpersonatedCredits = (
  type: 'ai_images' | 'ai_videos' | 'clipping_minutes'
) => {
  const fetch = useFetch();
  return useSWR<{ credits: number }>(
    `/copilot/credits?type=${type}`,
    async () => {
      return (await fetch(`/copilot/credits?type=${type}`)).json();
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
    }
  );
};

const useGrantedCredits = () => {
  const fetch = useFetch();
  return useSWR<{
    ai_images: number;
    ai_videos: number;
    clipping_minutes: number;
    periodStart: string | null;
  }>(
    '/billing/granted-credits',
    async () => {
      return (await fetch('/billing/granted-credits')).json();
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
    }
  );
};

interface CreditUsage {
  id: string;
  type: 'ai_images' | 'ai_videos' | 'clipping_minutes';
  credits: number;
  createdAt: string;
  source: string | null;
  path: string | null;
  clips: { id: string; title: string; path: string }[] | null;
}

const useCreditsUsage = (page: number) => {
  const fetch = useFetch();
  return useSWR<{
    from: string;
    to: string | null;
    hasMore: boolean;
    rows: CreditUsage[];
  }>(
    `/billing/credits-usage?page=${page}`,
    async () => {
      return (await fetch(`/billing/credits-usage?page=${page}`)).json();
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    }
  );
};

const CreditUsageMedia: FC<{ row: CreditUsage }> = ({ row }) => {
  const t = useT();

  if (row.credits < 0) {
    return <>-</>;
  }

  if (row.clips) {
    if (!row.clips.length) {
      return <>{t('no_clips_rendered', 'No clips rendered')}</>;
    }

    if (row.clips.length === 1) {
      return (
        <a
          href={row.clips[0].path}
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          {row.clips[0].title}
        </a>
      );
    }

    return (
      <select
        className="h-[32px] max-w-[220px] bg-newBgColorInner px-[8px] outline-none border-newTableBorder border rounded-[8px] text-[14px]"
        value=""
        onChange={(e) => {
          if (e.target.value) {
            window.open(e.target.value, '_blank', 'noopener,noreferrer');
          }
        }}
      >
        <option value="">
          {t('clips_count', '{{count}} clips', { count: row.clips.length })}
        </option>
        {row.clips.map((clip) => (
          <option key={clip.id} value={clip.path}>
            {clip.title}
          </option>
        ))}
      </select>
    );
  }

  if (row.path) {
    return (
      <a
        href={row.path}
        target="_blank"
        rel="noopener noreferrer"
        className="underline"
      >
        {t('open_media', 'Open media')}
      </a>
    );
  }

  if (row.source === 'design_editor') {
    return (
      <>
        {t(
          'design_editor_image_not_saved',
          'Generated in the design editor, not saved'
        )}
      </>
    );
  }

  return <>-</>;
};

const CreditsUsage: FC<{ page: number; setPage: (page: number) => void }> = ({
  page,
  setPage,
}) => {
  const t = useT();
  const { data } = useCreditsUsage(page);

  const typeLabel = (type: CreditUsage['type']) =>
    type === 'ai_images'
      ? t('billing_ai_images', 'AI images')
      : type === 'ai_videos'
      ? t('billing_ai_videos', 'AI videos')
      : t('billing_clipping_minutes', 'Clipping minutes');

  return (
    <div className="flex flex-col gap-[8px]">
      <div className="flex items-center justify-between">
        <div className="text-[14px] font-[600]">
          {t('credits_usage', 'Usage')}
          {data?.from && (
            <span className="font-[400] text-textItemBlur">
              {' '}
              ({fromUtc(data.from).format('D MMM, YYYY')} -{' '}
              {data.to
                ? fromUtc(data.to).format('D MMM, YYYY')
                : t('now', 'now')}
              )
            </span>
          )}
        </div>
        <div className="flex gap-[8px]">
          <Button
            onClick={() => setPage(page + 1)}
            disabled={!data?.hasMore}
            className="rounded-[4px] !h-[32px]"
          >
            {t('previous_period', 'Previous period')}
          </Button>
          <Button
            onClick={() => setPage(page - 1)}
            disabled={!page}
            className="rounded-[4px] !h-[32px]"
          >
            {t('next_period', 'Next period')}
          </Button>
        </div>
      </div>
      <div className="max-h-[300px] overflow-y-auto">
        {!data?.rows?.length ? (
          <div className="text-center py-[20px] text-newTextColor/60">
            {t('no_credits_usage', 'No usage in this period')}
          </div>
        ) : (
          <table className="w-full text-[14px]">
            <thead>
              <tr className="text-left border-b border-newTableBorder">
                <th className="p-[8px]">{t('date', 'Date')}</th>
                <th className="p-[8px]">{t('type', 'Type')}</th>
                <th className="p-[8px]">{t('amount', 'Amount')}</th>
                <th className="p-[8px]">{t('media', 'Media')}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.id} className="border-b border-newTableBorder">
                  <td className="p-[8px] whitespace-nowrap">
                    {fromUtc(row.createdAt).format('D MMM, YYYY HH:mm')}
                  </td>
                  <td className="p-[8px]">
                    {row.credits < 0
                      ? t('granted_type', 'Granted {{type}}', {
                          type: typeLabel(row.type),
                        })
                      : typeLabel(row.type)}
                  </td>
                  <td
                    className={`p-[8px] ${
                      row.credits < 0 ? 'text-green-400' : ''
                    }`}
                  >
                    {row.credits < 0 ? `+${-row.credits}` : row.credits}
                  </td>
                  <td className="p-[8px]">
                    <CreditUsageMedia row={row} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

const GrantCreditsModal: FC = () => {
  const fetch = useFetch();
  const toast = useToaster();
  const t = useT();
  const user = useUser();
  const { data: images, mutate: mutateImages } =
    useImpersonatedCredits('ai_images');
  const { data: videos, mutate: mutateVideos } =
    useImpersonatedCredits('ai_videos');
  const { data: clipping, mutate: mutateClipping } =
    useImpersonatedCredits('clipping_minutes');
  const { data: granted, mutate: mutateGranted } = useGrantedCredits();
  const [addImages, setAddImages] = useState('0');
  const [addVideos, setAddVideos] = useState('0');
  const [addClipping, setAddClipping] = useState('0');
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(0);
  const [tab, setTab] = useState<'usage' | 'grant'>('usage');
  const { mutate: mutateUsage } = useCreditsUsage(page);

  const tier = pricing[user?.tier?.current || 'FREE'];
  const toCount = (value: string) => Math.max(parseInt(value, 10) || 0, 0);

  const submit = useCallback(async () => {
    setSaving(true);
    try {
      const response = await fetch('/billing/grant-credits', {
        method: 'POST',
        body: JSON.stringify({
          ai_images: toCount(addImages),
          ai_videos: toCount(addVideos),
          clipping_minutes: toCount(addClipping),
        }),
      });
      if (!response.ok) {
        toast.show(
          (await response.json()).message ||
            t('could_not_grant_credits', 'Could not add the credits'),
          'warning'
        );
        return;
      }
      toast.show(t('credits_granted', 'Credits added'));
      setAddImages('0');
      setAddVideos('0');
      setAddClipping('0');
      await Promise.all([
        mutateImages(),
        mutateVideos(),
        mutateClipping(),
        mutateGranted(),
        mutateUsage(),
      ]);
    } finally {
      setSaving(false);
    }
  }, [addImages, addVideos, addClipping, mutateUsage]);

  const columns = [
    {
      label: t('billing_ai_images', 'AI images'),
      left: images?.credits,
      total: tier?.image_generation_count,
      inputLabel: t('add_image_credits', 'Add image credits'),
      name: 'ai_images',
      value: addImages,
      setValue: setAddImages,
    },
    {
      label: t('billing_ai_videos', 'AI videos'),
      left: videos?.credits,
      total: tier?.generate_videos,
      inputLabel: t('add_video_credits', 'Add video credits'),
      name: 'ai_videos',
      value: addVideos,
      setValue: setAddVideos,
    },
    {
      label: t('billing_clipping_minutes', 'Clipping minutes'),
      left: clipping?.credits,
      total: tier?.clipping_minutes,
      inputLabel: t('add_clipping_minutes', 'Add clipping minutes'),
      name: 'clipping_minutes',
      value: addClipping,
      setValue: setAddClipping,
    },
  ];

  return (
    <div className="flex flex-col gap-[16px] w-[720px] max-w-full">
      <div className="flex gap-[8px]">
        {columns.map((p) => (
          <div
            key={p.name}
            className="flex-1 flex flex-col gap-[2px] rounded-[8px] border border-newTableBorder px-[16px] py-[10px]"
          >
            <div className="text-[12px] text-textItemBlur">{p.label}</div>
            <div className="text-[16px] font-[600]">
              {typeof p.left === 'number' ? Math.max(p.left, 0) : '-'}
              <span className="text-[14px] font-[400] text-textItemBlur">
                {' / '}
                {p.total ?? 0}
              </span>
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-[6px]">
        {(['usage', 'grant'] as const).map((m) => (
          <button
            key={m}
            type="button"
            className={clsx(
              'cursor-pointer px-[14px] h-[36px] text-[13px] font-[500] rounded-[8px] transition-colors',
              tab === m
                ? 'bg-[#612BD3] text-white'
                : 'bg-btnSimple text-customColor18 hover:bg-boxHover hover:text-textColor'
            )}
            onClick={() => setTab(m)}
          >
            {m === 'usage'
              ? t('credits_usage_tab', 'Usage')
              : t('grant_credits_tab', 'Grant credits')}
          </button>
        ))}
      </div>
      {tab === 'usage' ? (
        <CreditsUsage page={page} setPage={setPage} />
      ) : (
        <div className="flex flex-col gap-[16px]">
          <div className="flex flex-col gap-[4px] text-[14px]">
            <div>
              {t('current_period_started_on', 'Current period started on:')}{' '}
              <span className="font-[600]">
                {granted?.periodStart
                  ? fromUtc(granted.periodStart).format('D MMM, YYYY')
                  : '-'}
              </span>
            </div>
            <div>
              {t('granted_image_credits', 'Image credits granted this period:')}{' '}
              <span className="font-[600]">{granted?.ai_images ?? '-'}</span>
            </div>
            <div>
              {t('granted_video_credits', 'Video credits granted this period:')}{' '}
              <span className="font-[600]">{granted?.ai_videos ?? '-'}</span>
            </div>
            <div>
              {t(
                'granted_clipping_minutes',
                'Clipping minutes granted this period:'
              )}{' '}
              <span className="font-[600]">
                {granted?.clipping_minutes ?? '-'}
              </span>
            </div>
          </div>
          <div className="flex gap-[8px]">
            {columns.map((p) => (
              <div key={p.name} className="flex-1">
                <Input
                  label={p.inputLabel}
                  name={p.name}
                  type="number"
                  min={0}
                  disableForm={true}
                  value={p.value}
                  onChange={(e) => p.setValue(e.target.value)}
                />
              </div>
            ))}
          </div>
          <Button
            onClick={submit}
            loading={saving}
            disabled={columns.every((p) => !toCount(p.value))}
            className="rounded-[4px]"
          >
            {t('add_credits', 'Add Credits')}
          </Button>
        </div>
      )}
    </div>
  );
};

const GrantCredits = () => {
  const { openModal } = useModals();
  const t = useT();

  const handleClick = useCallback(() => {
    openModal({
      title: (
        <div className="flex items-center gap-[8px]">
          {t('ai_credits', 'AI Credits')}
          <div
            data-tooltip-id="tooltip"
            data-tooltip-content={t(
              'granted_credits_one_off',
              'Granted credits are one-off: they count only in the current billing period.\nWhatever is unused stops counting when the next period starts, and only the plan credits renew.'
            )}
            className="cursor-help text-textItemBlur"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4M12 8h.01" />
            </svg>
          </div>
        </div>
      ),
      children: () => <GrantCreditsModal />,
    });
  }, []);

  return (
    <div
      className="px-[10px] rounded-[4px] bg-blue-600 text-white cursor-pointer whitespace-nowrap"
      onClick={handleClick}
    >
      {t('ai_credits', 'AI Credits')}
    </div>
  );
};

const PurgeDataModal: FC<{ id?: string; close: () => void }> = ({
  id,
  close,
}) => {
  const fetch = useFetch();
  const toast = useToaster();
  const t = useT();
  const [safetyNets, setSafetyNets] = useState(false);
  const [purging, setPurging] = useState(false);

  const submit = useCallback(async () => {
    setPurging(true);
    try {
      const response = await fetch('/user/purge', {
        method: 'POST',
        body: JSON.stringify({ id, safetyNets }),
      });
      if (!response.ok) {
        const { message } = await response.json().catch(() => ({
          message: '',
        }));
        toast.show(
          message || t('could_not_start_purge', 'Could not start the purge'),
          'warning'
        );
        return;
      }
      toast.show(
        t('purge_started', 'The purge started, it runs in the background')
      );
      close();
    } finally {
      setPurging(false);
    }
  }, [id, safetyNets]);

  return (
    <div className="flex flex-col gap-[16px] max-w-[600px]">
      <div>
        {t(
          'purge_data_confirm',
          'This deletes the files of this deleted account and its saved payment methods, and replaces everything else it stored with random values. This cannot be undone.'
        )}
      </div>
      <div className="flex gap-[10px]">
        <Checkbox
          disableForm={true}
          checked={safetyNets}
          variant="hollow"
          onChange={(e) => setSafetyNets(e.target.value)}
        />
        <div>
          {t(
            'purge_safety_nets',
            'Also replace the scrambled channel and page IDs we keep as a safety net. The channels can then be connected in a new trial, and people who answered STOP can get automated messages again, also from other accounts that use the same page. Only for GDPR requests that need it.'
          )}
        </div>
      </div>
      <div className="flex gap-[12px]">
        <Button className="!bg-red-800" onClick={submit} loading={purging}>
          {t('yes_purge_data', 'Yes, purge the data')}
        </Button>
        <Button onClick={close}>{t('no_go_back', 'No, go back')}</Button>
      </div>
    </div>
  );
};

const PurgeData = () => {
  const user = useUser();
  const { openModal } = useModals();
  const t = useT();

  const handleClick = useCallback(() => {
    openModal({
      title: t('purge_data_title', 'Purge Data?'),
      destructive: true,
      children: (close) => <PurgeDataModal id={user?.id} close={close} />,
    });
  }, [user?.id]);

  return (
    <div
      className="px-[10px] rounded-[4px] bg-red-700 text-white cursor-pointer whitespace-nowrap"
      onClick={handleClick}
    >
      {t('purge_data', 'Purge Data')}
    </div>
  );
};

const ViewErrors = () => {
  const t = useT();
  const handleClick = useCallback(() => {
    window.location.href = '/admin/errors';
  }, []);
  return (
    <div
      className="px-[10px] rounded-[4px] bg-blue-700 text-white cursor-pointer whitespace-nowrap"
      onClick={handleClick}
    >
      {t('view_errors', 'View Errors')}
    </div>
  );
};

const ViewStats = () => {
  const t = useT();
  const handleClick = useCallback(() => {
    window.location.href = '/admin/stats';
  }, []);
  return (
    <div
      className="px-[10px] rounded-[4px] bg-purple-700 text-white cursor-pointer whitespace-nowrap"
      onClick={handleClick}
    >
      {t('view_stats', 'View Stats')}
    </div>
  );
};

const ViewBlockedDomains = () => {
  const t = useT();
  const handleClick = useCallback(() => {
    window.location.href = '/admin/blocked-domains';
  }, []);
  return (
    <div
      className="px-[10px] rounded-[4px] bg-blue-700 text-white cursor-pointer whitespace-nowrap"
      onClick={handleClick}
    >
      {t('blocked_domains', 'Blocked Domains')}
    </div>
  );
};

const ImportDebugPost = () => {
  const { openModal } = useModals();
  const t = useT();

  const handleClick = useCallback(() => {
    openModal({
      title: t('import_debug_post', 'Import Debug Post'),
      maxSize: 800,
      children: (close) => <ImportDebugPostModal close={close} />,
    });
  }, []);

  return (
    <div
      className="px-[10px] rounded-[4px] bg-yellow-600 text-white cursor-pointer whitespace-nowrap"
      onClick={handleClick}
    >
      {t('import_debug_post', 'Import Debug Post')}
    </div>
  );
};

const SwitchUser = () => {
  const fetch = useFetch();
  const t = useT();
  const toaster = useToaster();
  const currentUser = useUser();
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<{
    id: string;
    name: string;
    email: string;
  } | null>(null);
  const [switching, setSwitching] = useState(false);

  const load = useCallback(async () => {
    if (!name) {
      return [];
    }
    return await (await fetch(`/user/impersonate?name=${name}`)).json();
  }, [name]);

  const { data } = useSWR(`/switch-search-${name}`, load, {
    refreshWhenHidden: false,
    revalidateOnMount: true,
    revalidateOnReconnect: false,
    revalidateOnFocus: false,
    refreshWhenOffline: false,
    revalidateIfStale: false,
    refreshInterval: 0,
  });

  const mapData = useMemo(() => {
    // one row per user-organization: dedupe by user id, drop the impersonated
    // user and deleted accounts
    const seen = new Set<string>();
    return (data || [])
      .filter(
        (curr: any) =>
          curr?.user?.id !== currentUser?.id && !curr?.user?.deletedAt
      )
      .filter((curr: any) => {
        if (seen.has(curr?.user?.id)) {
          return false;
        }
        seen.add(curr?.user?.id);
        return true;
      })
      .map((curr: any) => ({
        id: curr?.user?.id,
        name: curr?.user?.name,
        email: curr?.user?.email,
        orgs: (data || [])
          .filter((org: any) => org?.user?.id === curr?.user?.id)
          .map(
            (org: any) =>
              `${org?.organization?.name} (${org?.role} / ${
                org?.organization?.subscription?.subscriptionTier || 'FREE'
              })`
          )
          .join(', '),
      }));
  }, [data, currentUser?.id]);

  const pick = useCallback(
    (item: { id: string; name: string; email: string }) => () => {
      setSelected(item);
      setName('');
    },
    []
  );

  const doSwitch = useCallback(async () => {
    if (!selected) {
      return;
    }
    if (
      !(await deleteDialog(
        t(
          'switch_user_confirm',
          `This will replace the current account's login with ${selected.email}. All data and the subscription stay with the account — only the login changes, and the new login gains its full access. Switch back to revert.`
        ),
        t('yes_switch', 'Yes, switch'),
        t('switch_user_title', 'Switch User?'),
        t('no_cancel', 'No, cancel')
      ))
    ) {
      return;
    }
    setSwitching(true);
    try {
      const res = await fetch('/user/switch', {
        method: 'POST',
        body: JSON.stringify({ id: selected.id }),
      });
      // customFetch does not throw on HTTP errors
      if (!res.ok) {
        throw new Error(await res.text().catch(() => ''));
      }
      window.location.reload();
    } catch {
      setSwitching(false);
      toaster.show(
        t('switch_user_failed', 'The user switch failed and nothing was changed'),
        'warning'
      );
    }
  }, [selected]);

  return (
    <div className="relative flex items-center gap-[10px]">
      <div className="flex-1 min-w-[220px]">
        <Input
          autoComplete="off"
          placeholder={t('select_user_to_switch_to', 'Select user to switch to')}
          name="switchUser"
          disableForm={true}
          label=""
          removeError={true}
          value={
            selected
              ? `${selected.name ? `${selected.name} - ` : ''}${selected.email}`
              : name
          }
          onChange={(e) => {
            setSelected(null);
            setName(e.target.value);
          }}
        />
      </div>
      <Button
        onClick={doSwitch}
        loading={switching}
        disabled={!selected}
        className="rounded-[4px] whitespace-nowrap"
      >
        {t('switch_user', 'Switch User')}
      </Button>
      {!!mapData?.length && !selected && (
        <>
          <div
            className="bg-primary/80 fixed start-0 top-0 w-full h-full z-[998]"
            onClick={() => setName('')}
          />
          <div className="absolute top-[100%] start-0 w-max min-w-full max-w-[90vw] bg-sixth border border-customColor6 text-textColor z-[999]">
            {mapData.map((item: any) => (
              <div
                onClick={pick(item)}
                key={item?.id}
                className="p-[10px] border-b border-customColor6 hover:bg-tableBorder cursor-pointer whitespace-nowrap truncate"
              >
                {t('user_1', 'user:')}
                {item?.id?.split('-')?.at(-1)} -{' '}
                {item?.name ? `${item?.name} - ` : ''}
                {item?.email}
                {item?.orgs ? ` - ${item?.orgs}` : ''}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export const Impersonate = () => {
  const fetch = useFetch();
  const [name, setName] = useState('');
  const { isSecured, billingEnabled } = useVariables();
  const user = useUser();
  const load = useCallback(async () => {
    if (!name) {
      return [];
    }
    const value = await (
      await fetch(`/user/impersonate?name=${encodeURIComponent(name)}`)
    ).json();
    return value;
  }, [name]);
  const stopImpersonating = useCallback(async () => {
    if (!isSecured) {
      setCookie('impersonate', '', -10);
    } else {
      await fetch(`/user/impersonate`, {
        method: 'POST',
        body: JSON.stringify({
          id: '',
        }),
      });
    }
    window.location.reload();
  }, []);
  const t = useT();

  const setUser = useCallback(
    (userId: string) => async () => {
      await fetch(`/user/impersonate`, {
        method: 'POST',
        body: JSON.stringify({
          id: userId,
        }),
      });
      window.location.reload();
    },
    []
  );
  const { data } = useSWR(`/impersonate-${name}`, load, {
    refreshWhenHidden: false,
    revalidateOnMount: true,
    revalidateOnReconnect: false,
    revalidateOnFocus: false,
    refreshWhenOffline: false,
    revalidateIfStale: false,
    refreshInterval: 0,
  });
  const mapData = useMemo(() => {
    return data?.map(
      (curr: any) => ({
        id: curr?.id,
        name: curr?.user?.name,
        email: curr?.user?.email,
        orgName: curr?.organization?.name,
        role: curr?.role,
        tier: curr?.organization?.subscription?.subscriptionTier || 'FREE',
        providerName:
          curr?.user?.providerName === 'LOCAL'
            ? 'PASSWORD'
            : curr?.user?.providerName,
        deleted: !!curr?.user?.deletedAt,
      }),
      []
    );
  }, [data]);
  return (
    <div>
      <div className="bg-forth h-[52px] mobile:h-auto mobile:py-[8px] mobile:px-[8px] flex justify-center items-center border-input border rounded-[8px] text-white">
        <div
          className={`relative flex flex-col ${
            user?.impersonate ? 'w-full px-[20px] mobile:px-0' : 'w-[600px] mobile:w-full'
          }`}
        >
          <div className="relative z-[1]">
            {user?.impersonate ? (
              <div className="text-center flex justify-center items-center gap-[10px] mobile:flex-wrap">
                <ImpersonatedUser />
                <div>
                  <div
                    className="px-[10px] rounded-[4px] bg-red-500 text-white cursor-pointer"
                    onClick={stopImpersonating}
                  >
                    X
                  </div>
                </div>
                {user?.tier?.current === 'FREE' && !user?.deletedAt && (
                  <Subscription />
                )}
                {user?.tier?.team_members && <AddTeamMember />}
                {billingEnabled && <ManageBilling />}
                {billingEnabled && !user?.deletedAt && <GrantCredits />}
                {!user?.deletedAt && <SwitchUser />}
                {!!user?.deletedAt && <PurgeData />}
              </div>
            ) : (
              <div className="flex items-center gap-[10px] mobile:flex-wrap">
                <div className="flex-1 mobile:basis-full">
                  <Input
                    autoComplete="off"
                    placeholder="Write the user details"
                    name="impersonate"
                    disableForm={true}
                    label=""
                    removeError={true}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <ImportDebugPost />
                <AddAnnouncement />
                <ViewErrors />
                <ViewStats />
                <ViewBlockedDomains />
              </div>
            )}
          </div>
          {!!data?.length && (
            <>
              <div
                className="bg-primary/80 fixed start-0 top-0 w-full h-full z-[998]"
                onClick={() => setName('')}
              />
              <div className="absolute top-[100%] w-max min-w-full max-w-[90vw] start-0 bg-sixth border border-customColor6 text-textColor z-[999]">
                {mapData?.map((user: any) => (
                  <div
                    onClick={setUser(user?.id)}
                    key={user?.id}
                    className="p-[10px] border-b border-customColor6 hover:bg-tableBorder cursor-pointer whitespace-nowrap truncate"
                  >
                    {t('user_1', 'user:')}
                    {user?.id?.split('-')?.at(-1)}
                    {user?.deleted && ` - ${t('deleted', 'deleted')}`} - {user?.name} -{' '}
                    {user?.email}{' '}
                    - {user?.orgName} ({user?.role} / {user?.tier} / {user?.providerName})
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
