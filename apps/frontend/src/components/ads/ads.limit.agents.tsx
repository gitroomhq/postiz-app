'use client';

import { FC, useCallback, useEffect, useId, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import {
  AdsAgentInterface,
  adsErrorMessage,
  useAdsAgents,
} from '@gitroom/frontend/components/ads/use.ads';
import { adsButtonClass } from '@gitroom/frontend/components/ads/ads.menu';
import { inputClass } from '@gitroom/frontend/components/ads/ads.launch.fields';

// the most changes a day: empty is no cap, undefined is not a whole number
// from 1 to 1000
const toCap = (value: string) => {
  if (value.trim() === '') {
    return null;
  }
  const number = Number(value.trim());
  return Number.isInteger(number) && number >= 1 && number <= 1000
    ? number
    : undefined;
};

// One agent: what it may do and how many changes a day, saved on its own
const AdsAgentRow: FC<{ agent: AdsAgentInterface; onSaved: () => void }> = ({
  agent,
  onSaved,
}) => {
  const t = useT();
  const uid = useId();
  const fetch = useFetch();
  const toaster = useToaster();
  const [level, setLevel] = useState(agent.level);
  const [cap, setCap] = useState(agent.maxChangesPerDay?.toString() ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLevel(agent.level);
    setCap(agent.maxChangesPerDay?.toString() ?? '');
  }, [agent.level, agent.maxChangesPerDay]);

  const levels: Record<
    AdsAgentInterface['level'],
    { label: string; description: string }
  > = {
    STANDARD: {
      label: t('ads_agent_level_standard', 'Standard'),
      description: t(
        'ads_agent_level_standard_description',
        'The spend limit rules of each ad account decide what waits for a person'
      ),
    },
    PROPOSE_ONLY: {
      label: t('ads_agent_level_propose_only', 'Propose only'),
      description: t(
        'ads_agent_level_propose_only_description',
        'Every change it proposes waits for a person'
      ),
    },
    READ_ONLY: {
      label: t('ads_agent_level_read_only', 'Read only'),
      description: t(
        'ads_agent_level_read_only_description',
        "Can read the numbers, can't propose changes"
      ),
    },
  };

  const parsed = toCap(cap);
  const capError =
    parsed === undefined
      ? t('ads_agent_cap_invalid', 'Enter a whole number from 1 to 1000')
      : '';
  const changed = level !== agent.level || parsed !== agent.maxChangesPerDay;

  const save = useCallback(async () => {
    if (parsed === undefined) {
      return;
    }
    setSaving(true);
    const response = await fetch(`/ads/agents/${agent.oauthAppId}`, {
      method: 'PUT',
      body: JSON.stringify({ level, maxChangesPerDay: parsed }),
    }).catch(() => undefined);
    setSaving(false);
    if (!response?.ok) {
      toaster.show(
        adsErrorMessage(
          await response?.json().catch(() => ({})),
          t('ads_agent_not_saved', 'Could not save what this agent may do')
        ),
        'warning'
      );
      return;
    }
    toaster.show(
      t('ads_agent_saved', 'Saved for {{name}}', {
        name: agent.name,
        interpolation: { escapeValue: false },
      }),
      'success'
    );
    onSaved();
  }, [agent, level, parsed]);

  return (
    <li className="flex flex-col gap-[12px] p-[12px] rounded-[8px] border border-newTableBorder">
      <div className="flex flex-col gap-[2px] min-w-0">
        <span className="text-[14px] font-[500] truncate">{agent.name}</span>
        <span className="text-[12px] text-textItemBlur">
          {t(
            'ads_agent_connected_on',
            'Connected {{date}} · changes in the last 24 hours: {{count}}',
            {
              date: newDayjs(agent.connectedAt).format('MMM D, YYYY'),
              count: agent.changesToday,
            }
          )}
        </span>
      </div>
      <div className="grid grid-cols-2 mobile:grid-cols-1 gap-[12px]">
        <div className="flex flex-col gap-[6px] min-w-0">
          <label htmlFor={`${uid}-level`} className="text-[13px] font-[500]">
            {t('ads_agent_access', 'Access')}
          </label>
          <select
            id={`${uid}-level`}
            value={level}
            onChange={(event) =>
              setLevel(event.target.value as AdsAgentInterface['level'])
            }
            className={inputClass}
          >
            {(Object.keys(levels) as Array<AdsAgentInterface['level']>).map(
              (option) => (
                <option key={option} value={option}>
                  {levels[option].label}
                </option>
              )
            )}
          </select>
          <span className="text-[12px] text-textItemBlur">
            {levels[level].description}
          </span>
        </div>
        <div className="flex flex-col gap-[6px] min-w-0">
          <label htmlFor={`${uid}-cap`} className="text-[13px] font-[500]">
            {t('ads_agent_cap', 'Most changes a day')}
            <span className="font-[400] text-textItemBlur">
              {' '}
              {t('ads_optional', '(optional)')}
            </span>
          </label>
          <input
            id={`${uid}-cap`}
            value={cap}
            disabled={level === 'READ_ONLY'}
            inputMode="numeric"
            placeholder={t('ads_limit_none', 'No limit')}
            aria-invalid={!!capError || undefined}
            aria-describedby={capError ? `${uid}-cap-error` : undefined}
            onChange={(event) => setCap(event.target.value)}
            className={inputClass}
          />
          {capError ? (
            <span id={`${uid}-cap-error`} className="text-[12px] text-red-400">
              {capError}
            </span>
          ) : (
            <span className="text-[12px] text-textItemBlur">
              {t(
                'ads_agent_cap_description',
                'Counted over the last 24 hours, more are refused'
              )}
            </span>
          )}
        </div>
      </div>
      {changed && (
        <div className="flex justify-end">
          <Button
            loading={saving}
            disabled={!!capError}
            className={adsButtonClass}
            onClick={save}
          >
            {t('save', 'Save')}
          </Button>
        </div>
      )}
    </li>
  );
};

// The AI agents connected to the organization through Postiz's MCP and what
// each may do with ads, on every ad account. Only an admin sees it.
export const AdsAgentsAccess: FC = () => {
  const t = useT();
  const { data, isLoading, error, mutate } = useAdsAgents(true);

  if (isLoading) {
    return (
      <div className="flex justify-center py-[12px]">
        <LoadingComponent />
      </div>
    );
  }

  if (error) {
    return <div className="text-[13px] text-red-400">{error.message}</div>;
  }

  if (!data?.length) {
    return (
      <div className="p-[12px] rounded-[8px] border border-newTableBorder text-[13px] text-textItemBlur">
        {t(
          'ads_agents_empty',
          "No AI agent is connected yet. An agent shows up here once someone connects it through Postiz's MCP, from Claude, ChatGPT or another AI app."
        )}
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-[10px]">
      {data.map((agent) => (
        <AdsAgentRow
          key={agent.oauthAppId}
          agent={agent}
          onSaved={() => mutate()}
        />
      ))}
    </ul>
  );
};
