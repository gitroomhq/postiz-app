'use client';

import { FC, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import { useAdsAdmin } from '@gitroom/frontend/components/ads/ads.changes';
import { AdsSegments } from '@gitroom/frontend/components/ads/ads.menu';
import {
  AdsChoice,
  Field,
  Section,
  inputClass,
} from '@gitroom/frontend/components/ads/ads.launch.fields';
import { AdsAgentsAccess } from '@gitroom/frontend/components/ads/ads.limit.agents';
import { useAdsResultTypes } from '@gitroom/frontend/components/ads/ads.overview.results';
import {
  AdAccountInterface,
  AdsActionType,
  AdsCapabilitiesInterface,
  AdsLevel,
  AdsProtectedEntityInterface,
  adsErrorMessage,
  adsLastDays,
  formatAdsMoney,
  parseAdsAmount,
  useAdsCampaigns,
  useAdsCapabilities,
  useAdsEntities,
  useAdsSpendLimit,
} from '@gitroom/frontend/components/ads/use.ads';

// a number typed in a field ("1,5" is 1.5, "1,000" is refused): null when
// empty (no limit), undefined when it is not a number of 0 or more with at
// most these decimals
const toNumber = (value: string, decimals: number) =>
  value.trim() === '' ? null : parseAdsAmount(value, decimals) ?? undefined;

// the level as the network names it ("Ad set"), or ours
const useLevelName = (capabilities?: AdsCapabilitiesInterface) => {
  const t = useT();
  return useCallback(
    (level: AdsLevel) =>
      capabilities?.levels[level] ||
      {
        CAMPAIGN: t('ads_campaign', 'Campaign'),
        ADSET: t('ads_ad_set', 'Ad set'),
        AD: t('ads_the_ad', 'Ad'),
      }[level],
    [capabilities]
  );
};

// Searches the ad account's campaigns (and its ad sets and ads, where the
// network lists them without their campaign) by name, to protect one
const AdsProtectedPicker: FC<{
  account: AdAccountInterface;
  capabilities?: AdsCapabilitiesInterface;
  value: AdsProtectedEntityInterface[];
  onAdd: (entity: AdsProtectedEntityInterface) => void;
  close: () => void;
}> = ({ account, capabilities, value, onAdd, close }) => {
  const t = useT();
  const uid = useId();
  const levelName = useLevelName(capabilities);
  const [level, setLevel] = useState<AdsLevel>('CAMPAIGN');
  const [text, setText] = useState('');
  const range = useMemo(
    () => adsLastDays(30, account.timezoneName),
    [account.timezoneName]
  );
  const expired = account.connection.refreshNeeded;
  const campaigns = useAdsCampaigns(
    account.id,
    range,
    expired || level !== 'CAMPAIGN'
  );
  const adSets = useAdsEntities(
    account.id,
    'ADSET',
    !expired && level === 'ADSET' ? 'all' : '',
    range
  );
  const ads = useAdsEntities(
    account.id,
    'AD',
    !expired && level === 'AD' ? 'all' : '',
    range
  );
  const list =
    level === 'CAMPAIGN' ? campaigns : level === 'ADSET' ? adSets : ads;
  const chosen = new Set(value.map((entity) => entity.id));
  const search = text.trim().toLowerCase();
  const matches = (list.data || []).filter(
    (row) =>
      row.status !== 'ARCHIVED' &&
      (!search || row.name.toLowerCase().includes(search))
  );
  const rows = matches.slice(0, 50);

  const levels: AdsLevel[] = capabilities?.listWithoutParent
    ? ['CAMPAIGN', 'ADSET', 'AD']
    : ['CAMPAIGN'];

  return (
    <div className="flex flex-col gap-[10px] p-[12px] rounded-[8px] border border-newTableBorder">
      {levels.length > 1 && (
        <AdsSegments
          value={level}
          onChange={setLevel}
          className="self-start mobile:self-stretch"
          options={levels.map((option) => ({
            value: option,
            label: levelName(option),
          }))}
        />
      )}
      <Field
        id={`${uid}-search`}
        label={t('ads_protect_search', 'Search by name')}
      >
        <input
          id={`${uid}-search`}
          value={text}
          autoFocus
          onChange={(event) => setText(event.target.value)}
          className={inputClass}
        />
      </Field>
      <div className="flex flex-col max-h-[220px] overflow-y-auto rounded-[8px] border border-newTableBorder">
        {expired ? (
          <div className="p-[10px] text-[13px] text-textItemBlur">
            {t(
              'ads_connection_expired_description',
              'The connection {{name}} expired. Connect it again to see this ad account.',
              {
                name: account.connection.name,
                interpolation: { escapeValue: false },
              }
            )}
          </div>
        ) : list.isLoading ? (
          <div className="flex justify-center p-[10px]">
            <LoadingComponent />
          </div>
        ) : list.error ? (
          <div className="p-[10px] text-[13px] text-red-400">
            {list.error.message}
          </div>
        ) : !rows.length ? (
          <div className="p-[10px] text-[13px] text-textItemBlur">
            {t('ads_no_results', 'Nothing found')}
          </div>
        ) : (
          rows.map((row) => (
            <button
              type="button"
              key={row.id}
              disabled={chosen.has(row.id)}
              onClick={() =>
                onAdd({ level, id: row.id, name: row.name.slice(0, 300) })
              }
              className="text-start px-[10px] py-[8px] text-[13px] hover:bg-boxHover disabled:opacity-40"
            >
              <div className="truncate">{row.name}</div>
              {(chosen.has(row.id) || !!row.metrics) && (
                <div className="text-[12px] text-textItemBlur truncate">
                  {chosen.has(row.id)
                    ? t('ads_protected_already', 'Protected')
                    : t(
                        'ads_protect_spent',
                        '{{amount}} spent in the last 30 days',
                        {
                          amount: formatAdsMoney(
                            row.metrics?.spend,
                            account.currency
                          ),
                        }
                      )}
                </div>
              )}
            </button>
          ))
        )}
        {matches.length > rows.length && (
          <div className="p-[10px] text-[12px] text-textItemBlur">
            {t('ads_protect_more', 'Type more of the name to see the rest')}
          </div>
        )}
      </div>
      <AutomationButton onClick={close} className="self-end">
        {t('ads_protect_done', 'Done')}
      </AutomationButton>
    </div>
  );
};

// The most a change made through Postiz may commit on the ad account, for
// people and agents alike, the account's goals, how long a change rests and
// what only a person may change. Only an admin changes it. Below it, what
// each AI agent of the organization may do.
export const AdsSpendLimitModal: FC<{
  account: AdAccountInterface;
  close: () => void;
}> = ({ account, close }) => {
  const t = useT();
  const uid = useId();
  const fetch = useFetch();
  const toaster = useToaster();
  const admin = useAdsAdmin();
  const { data, isLoading, error, mutate } = useAdsSpendLimit(account.id);
  const capabilities = useAdsCapabilities(account.id);
  const levelName = useLevelName(capabilities.data);
  const [daily, setDaily] = useState('');
  const [lifetime, setLifetime] = useState('');
  const [increase, setIncrease] = useState('');
  const [agentApply, setAgentApply] = useState(false);
  const [accountDaily, setAccountDaily] = useState('');
  const [monthly, setMonthly] = useState('');
  const [monthlyHard, setMonthlyHard] = useState(false);
  const [targetCpa, setTargetCpa] = useState('');
  const [targetRoas, setTargetRoas] = useState('');
  const [mainConversion, setMainConversion] = useState<AdsActionType | ''>('');
  const [cooldown, setCooldown] = useState<'network' | 'custom' | 'never'>(
    'network'
  );
  const [hours, setHours] = useState('');
  const [protectedEntities, setProtectedEntities] = useState<
    AdsProtectedEntityInterface[]
  >([]);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setDaily(data.limit?.maxDailyBudget?.toString() ?? '');
      setLifetime(data.limit?.maxLifetimeBudget?.toString() ?? '');
      setIncrease(data.limit?.maxIncreasePercent?.toString() ?? '');
      setAgentApply(!!data.limit?.agentApply);
      setAccountDaily(data.limit?.maxAccountDailyBudget?.toString() ?? '');
      setMonthly(data.limit?.monthlyBudget?.toString() ?? '');
      setMonthlyHard(!!data.limit?.monthlyBudgetHard);
      setTargetCpa(data.limit?.targetCpa?.toString() ?? '');
      setTargetRoas(data.limit?.targetRoas?.toString() ?? '');
      setMainConversion(data.limit?.mainConversion ?? '');
      const savedHours = data.limit?.cooldownHours ?? null;
      setCooldown(
        savedHours === null ? 'network' : savedHours === 0 ? 'never' : 'custom'
      );
      setHours(savedHours ? savedHours.toString() : '');
      setProtectedEntities(data.limit?.protectedEntities ?? []);
    }
  }, [data]);

  const decimals = data?.currencyDecimals ?? 2;
  const fieldId = (field: string) => `${uid}-${field}`;

  // an amount in the account's currency: empty is no limit
  const amountError = (value: string) => {
    if (toNumber(value, decimals) !== undefined) {
      return '';
    }
    // the same words as a budget typed anywhere else
    return decimals
      ? t(
          'ads_budget_digits',
          'Enter digits only, without thousands separators, like 1500 or {{example}}',
          { example: (1500.5).toFixed(decimals) }
        )
      : t(
          'ads_budget_digits_whole',
          'Enter a whole amount in digits only, without thousands separators, like 1500'
        );
  };
  const wholeError = (value: string, min: number, max: number) => {
    const number = toNumber(value, 0);
    return number === undefined ||
      (number !== null && (number < min || number > max))
      ? t(
          'ads_limit_invalid_whole_range',
          'Enter a whole number from {{min}} to {{max}}',
          {
            min,
            max,
          }
        )
      : '';
  };

  const errors: Record<string, string> = {
    daily: amountError(daily),
    lifetime: amountError(lifetime),
    increase: wholeError(increase, 0, 1000),
    accountDaily: amountError(accountDaily),
    monthly: amountError(monthly),
    targetCpa: amountError(targetCpa),
    targetRoas:
      toNumber(targetRoas, 2) === undefined
        ? t('ads_limit_invalid_roas', 'Enter a number like 3 or 2.5')
        : '',
    hours:
      cooldown !== 'custom'
        ? ''
        : !hours.trim()
        ? t('ads_limit_missing_hours', 'Enter the hours')
        : wholeError(hours, 1, 720),
  };
  const invalid = Object.values(errors).some(Boolean);

  const inputProps = (field: string) => ({
    id: fieldId(field),
    disabled: !admin,
    'aria-invalid': !!errors[field] || undefined,
    'aria-describedby': errors[field] ? `${fieldId(field)}-error` : undefined,
  });

  // the conversions the network counts, and the saved one even if it no
  // longer does
  const actions = useMemo(() => {
    const list = capabilities.data?.metrics.actions || [];
    return mainConversion && !list.includes(mainConversion)
      ? [...list, mainConversion]
      : list;
  }, [capabilities.data, mainConversion]);

  const actionLabels = useAdsResultTypes();

  const networkHours = capabilities.data?.editCooldownHours;

  const save = useCallback(async () => {
    if (invalid) {
      return;
    }
    setSaving(true);
    const response = await fetch(`/ads/accounts/${account.id}/limit`, {
      method: 'PUT',
      body: JSON.stringify({
        maxDailyBudget: toNumber(daily, decimals),
        maxLifetimeBudget: toNumber(lifetime, decimals),
        maxIncreasePercent: toNumber(increase, 0),
        agentApply,
        maxAccountDailyBudget: toNumber(accountDaily, decimals),
        cooldownHours:
          cooldown === 'network'
            ? null
            : cooldown === 'never'
            ? 0
            : toNumber(hours, 0),
        protectedEntities,
        targetCpa: toNumber(targetCpa, decimals),
        targetRoas: toNumber(targetRoas, 2),
        monthlyBudget: toNumber(monthly, decimals),
        // without a month's budget there is nothing to stop at
        monthlyBudgetHard: monthlyHard && !!monthly.trim(),
        mainConversion: mainConversion || null,
      }),
    }).catch(() => undefined);
    setSaving(false);
    if (!response?.ok) {
      toaster.show(
        adsErrorMessage(
          await response?.json().catch(() => ({})),
          t('ads_limit_not_saved', 'Could not save the spend limit')
        ),
        'warning'
      );
      return;
    }
    toaster.show(t('ads_limit_saved', 'Spend limit saved'), 'success');
    mutate();
    close();
  }, [
    invalid,
    decimals,
    daily,
    lifetime,
    increase,
    agentApply,
    accountDaily,
    cooldown,
    hours,
    protectedEntities,
    targetCpa,
    targetRoas,
    monthly,
    monthlyHard,
    mainConversion,
  ]);

  if (isLoading || capabilities.isLoading) {
    return (
      <div className="flex justify-center py-[24px]">
        <LoadingComponent />
      </div>
    );
  }

  if (error) {
    return <div className="text-[14px] text-red-400">{error.message}</div>;
  }

  const amountInput = (
    field: string,
    value: string,
    set: (value: string) => void
  ) => (
    <input
      {...inputProps(field)}
      value={value}
      inputMode="decimal"
      placeholder={t('ads_limit_none', 'No limit')}
      onChange={(event) => set(event.target.value)}
      className={inputClass}
    />
  );

  return (
    <div className="flex flex-col gap-[24px]">
      <div className="text-[14px] text-textItemBlur">
        {t(
          'ads_limit_description',
          'Changes made through Postiz, by your team or by an agent, can not set a budget above these limits. Changes made directly on the ad network are not affected. Leave a field empty for no limit.'
        )}
      </div>

      <Section title={t('ads_limit_spend_section', 'Spend limits')}>
        <div className="grid grid-cols-2 mobile:grid-cols-1 gap-[12px]">
          <Field
            id={fieldId('daily')}
            label={t('ads_limit_daily', 'Highest daily budget ({{currency}})', {
              currency: account.currency,
            })}
            error={errors.daily}
          >
            {amountInput('daily', daily, setDaily)}
          </Field>
          <Field
            id={fieldId('lifetime')}
            label={t(
              'ads_limit_lifetime',
              'Highest lifetime budget ({{currency}})',
              { currency: account.currency }
            )}
            error={errors.lifetime}
          >
            {amountInput('lifetime', lifetime, setLifetime)}
          </Field>
          <Field
            id={fieldId('increase')}
            label={t(
              'ads_limit_increase',
              'Highest raise of a budget at once (%)'
            )}
            error={errors.increase}
          >
            <input
              {...inputProps('increase')}
              value={increase}
              inputMode="numeric"
              placeholder={t('ads_limit_none', 'No limit')}
              onChange={(event) => setIncrease(event.target.value)}
              className={inputClass}
            />
          </Field>
          <Field
            id={fieldId('accountDaily')}
            label={t(
              'ads_limit_account_daily',
              'All campaigns together, a day ({{currency}})',
              { currency: account.currency }
            )}
            error={errors.accountDaily}
            hint={t(
              'ads_limit_account_daily_hint',
              'The most every running daily budget may add up to'
            )}
          >
            {amountInput('accountDaily', accountDaily, setAccountDaily)}
          </Field>
        </div>
        <AdsChoice
          type="checkbox"
          checked={agentApply}
          disabled={!admin}
          onChange={setAgentApply}
          title={t(
            'ads_limit_agent_apply',
            'Agents may apply changes that add spend within these limits'
          )}
          description={t(
            'ads_limit_agent_apply_description',
            'Off: every change of an agent (MCP) that adds spend waits for an admin to approve it. Archiving always waits for an admin.'
          )}
        />
      </Section>

      <Section
        title={t('ads_limit_month_section', "Month's budget")}
        description={t(
          'ads_limit_month_description',
          'What this ad account should spend in a calendar month. A change that adds spend is checked against where the month is heading.'
        )}
      >
        <Field
          id={fieldId('monthly')}
          label={t('ads_limit_monthly', "Month's budget ({{currency}})", {
            currency: account.currency,
          })}
          error={errors.monthly}
        >
          {amountInput('monthly', monthly, setMonthly)}
        </Field>
        <AdsChoice
          type="checkbox"
          checked={monthlyHard}
          disabled={!admin || !monthly.trim()}
          onChange={setMonthlyHard}
          title={t(
            'ads_limit_monthly_hard',
            'Stop changes that would go over it'
          )}
          description={t(
            'ads_limit_monthly_hard_description',
            'Off: a change that would go over it only shows a warning to whoever approves it.'
          )}
        />
      </Section>

      <Section
        title={t('ads_limit_goals_section', 'Goals')}
        description={t(
          'ads_limit_goals_description',
          'The account check measures your campaigns against these goals, and agents read them before they propose a change. Leave empty if you have none.'
        )}
      >
        <div className="grid grid-cols-2 mobile:grid-cols-1 gap-[12px]">
          <Field
            id={fieldId('targetCpa')}
            label={t(
              'ads_limit_target_cpa',
              'Target cost per result ({{currency}})',
              { currency: account.currency }
            )}
            error={errors.targetCpa}
          >
            <input
              {...inputProps('targetCpa')}
              value={targetCpa}
              inputMode="decimal"
              onChange={(event) => setTargetCpa(event.target.value)}
              className={inputClass}
            />
          </Field>
          <Field
            id={fieldId('targetRoas')}
            label={t(
              'ads_limit_target_roas',
              'Target return on ad spend (ROAS)'
            )}
            error={errors.targetRoas}
            hint={t(
              'ads_limit_target_roas_hint',
              'A plain number: 3 means 3x, three back for each one spent'
            )}
          >
            <input
              {...inputProps('targetRoas')}
              value={targetRoas}
              inputMode="decimal"
              onChange={(event) => setTargetRoas(event.target.value)}
              className={inputClass}
            />
          </Field>
        </div>
        {!!actions.length && (
          <Field
            id={fieldId('mainConversion')}
            label={t('ads_limit_main_conversion', 'Main conversion')}
            hint={t(
              'ads_limit_main_conversion_hint',
              'What counts as a result for this ad account'
            )}
          >
            <select
              {...inputProps('mainConversion')}
              value={mainConversion}
              onChange={(event) =>
                setMainConversion(event.target.value as AdsActionType | '')
              }
              className={inputClass}
            >
              <option value="">
                {t('ads_limit_main_conversion_none', 'Not set')}
              </option>
              {actions.map((action) => (
                <option key={action} value={action}>
                  {actionLabels[action] || action}
                </option>
              ))}
            </select>
          </Field>
        )}
      </Section>

      <Section
        title={t('ads_limit_cooldown_section', 'Rest between changes')}
        description={t(
          'ads_limit_cooldown_description',
          "After a budget or setting change, the ad network learns again. Another change to the same campaign or ad set within these hours starts the learning over: an agent's change then waits for a person, and yours shows a warning."
        )}
      >
        <div className="grid grid-cols-2 mobile:grid-cols-1 gap-[12px]">
          <Field
            id={fieldId('cooldown')}
            label={t('ads_limit_cooldown', 'Hold a change for')}
            hint={
              cooldown === 'network' && capabilities.data
                ? networkHours
                  ? t(
                      'ads_limit_cooldown_network_hours',
                      "The ad network's own learning phase: {{hours}} hours",
                      { hours: networkHours }
                    )
                  : t(
                      'ads_limit_cooldown_network_none',
                      "The ad network's own learning phase: none"
                    )
                : undefined
            }
          >
            <select
              {...inputProps('cooldown')}
              value={cooldown}
              onChange={(event) =>
                setCooldown(
                  event.target.value as 'network' | 'custom' | 'never'
                )
              }
              className={inputClass}
            >
              <option value="network">
                {t(
                  'ads_limit_cooldown_network',
                  "The ad network's learning phase"
                )}
              </option>
              <option value="custom">
                {t('ads_limit_cooldown_custom', 'A number of hours')}
              </option>
              <option value="never">
                {t('ads_limit_cooldown_never', 'Never hold a change')}
              </option>
            </select>
          </Field>
          {cooldown === 'custom' && (
            <Field
              id={fieldId('hours')}
              label={t('ads_limit_cooldown_hours', 'Hours')}
              error={errors.hours}
            >
              <input
                {...inputProps('hours')}
                value={hours}
                inputMode="numeric"
                onChange={(event) => setHours(event.target.value)}
                className={inputClass}
              />
            </Field>
          )}
        </div>
      </Section>

      <Section
        title={t('ads_limit_protected_section', 'Protected')}
        description={t(
          'ads_limit_protected_description',
          'Only a person can change these and what is directly in them. A change an agent proposes to them is refused.'
        )}
      >
        {protectedEntities.length ? (
          <ul className="flex flex-col rounded-[8px] border border-newTableBorder divide-y divide-newTableBorder">
            {protectedEntities.map((entity) => (
              <li
                key={entity.id}
                className="flex items-center gap-[10px] min-h-[44px] px-[12px] py-[6px]"
              >
                <span className="shrink-0 h-[22px] px-[8px] inline-flex items-center rounded-[6px] bg-boxFocused text-textItemFocused text-[12px]">
                  {levelName(entity.level)}
                </span>
                <span className="flex-1 min-w-0 truncate text-[14px]">
                  {entity.name}
                </span>
                {admin && (
                  <button
                    type="button"
                    onClick={() =>
                      setProtectedEntities((current) =>
                        current.filter((row) => row.id !== entity.id)
                      )
                    }
                    aria-label={t('remove_item', 'Remove {{name}}', {
                      name: entity.name,
                      interpolation: { escapeValue: false },
                    })}
                    className="shrink-0 w-[28px] h-[28px] rounded-[6px] flex items-center justify-center text-textItemBlur hover:text-newTextColor hover:bg-boxHover"
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-[13px] text-textItemBlur">
            {t('ads_limit_protected_empty', 'Nothing is protected.')}
          </div>
        )}
        {admin &&
          // the server keeps up to 200
          protectedEntities.length < 200 &&
          (adding ? (
            <AdsProtectedPicker
              account={account}
              capabilities={capabilities.data}
              value={protectedEntities}
              onAdd={(entity) =>
                setProtectedEntities((current) => [...current, entity])
              }
              close={() => setAdding(false)}
            />
          ) : (
            <AutomationButton plus onClick={() => setAdding(true)}>
              {t('ads_limit_protect_add', 'Add')}
            </AutomationButton>
          ))}
      </Section>

      {admin ? (
        <div className="flex justify-end">
          <Button onClick={save} loading={saving} disabled={invalid}>
            {t('save', 'Save')}
          </Button>
        </div>
      ) : (
        <div className="text-[13px] text-textItemBlur">
          {t(
            'ads_limit_admin_only',
            'Only an admin can change the spend limit'
          )}
        </div>
      )}

      {admin && (
        <div className="flex flex-col pt-[24px] border-t border-newBorder">
          <Section
            title={t('ads_agents_section', 'AI agents')}
            description={t(
              'ads_agents_description',
              'For the whole organization, on every ad account, not only this one. Each agent is saved on its own. A new agent starts at Standard.'
            )}
          >
            <AdsAgentsAccess />
          </Section>
        </div>
      )}
    </div>
  );
};
