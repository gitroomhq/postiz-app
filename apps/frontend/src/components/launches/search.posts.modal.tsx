'use client';

import React, { FC, useCallback, useMemo, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { useDebounce } from 'use-debounce';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  CalendarContext,
  useCalendar,
} from '@gitroom/frontend/components/launches/calendar.context';
import {
  CalendarItem,
  usePostActions,
} from '@gitroom/frontend/components/launches/calendar';
import { SelectCustomer } from '@gitroom/frontend/components/launches/select.customer';
import { SelectChannels } from '@gitroom/frontend/components/launches/select.channels';
import { DNDProvider } from '@gitroom/frontend/components/launches/helpers/dnd.provider';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import {
  fromUtc,
  newDayjs,
} from '@gitroom/frontend/components/layout/set.timezone';
import { isUSCitizen } from '@gitroom/frontend/components/launches/helpers/isuscitizen.utils';

const useSearchPosts = (params: string) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return (await fetch(`/posts/search?${params}`)).json();
  }, [params]);
  return useSWR(`/posts-search-${params}`, load, {
    revalidateOnFocus: false,
  });
};

const SearchPostsPage: FC<{
  params: string;
  cursor: number;
  isLast: boolean;
  onMutate: () => void;
  loadMore: (cursor: number) => void;
}> = ({ params, cursor, isLast, onMutate, loadMore }) => {
  const t = useT();
  const user = useUser();
  const { integrations } = useCalendar();
  const modal = useModals();
  const { data, isLoading } = useSearchPosts(`${params}&cursor=${cursor}`);
  const {
    editPost,
    deletePost,
    copyDebugJson,
    openStatistics,
    openMissingRelease,
    openPost,
  } = usePostActions(onMutate, () => modal.closeById('add-edit-modal'));

  if (isLoading) {
    return (
      <div className="text-textColor text-center py-[20px]">
        {t('loading', 'Loading...')}
      </div>
    );
  }

  if (!data?.posts?.length && !data?.hasMore) {
    return (
      <div className="text-textColor text-center py-[20px]">
        {cursor
          ? t('no_more_posts_found', 'No more posts found')
          : t('no_posts_found', 'No posts found')}
      </div>
    );
  }

  return (
    <>
      {(data?.posts || []).map((post: any) => (
        <div key={post.id} className="flex flex-col gap-[4px]">
          <div className="text-textColor/50 text-[12px]">
            {fromUtc(post.publishDate).format(
              isUSCitizen() ? 'MM/DD/YYYY hh:mm A' : 'DD/MM/YYYY HH:mm'
            )}
          </div>
          <CalendarItem
            display="day"
            isBeforeNow={false}
            date={fromUtc(post.publishDate)}
            state={post.state}
            statistics={openStatistics(post.id)}
            missingRelease={openMissingRelease(post.id)}
            openPost={openPost(post)}
            editPost={editPost(post, false)}
            duplicatePost={editPost(post, true)}
            copyDebugJson={user?.isSuperAdmin ? copyDebugJson(post) : undefined}
            post={post}
            integrations={integrations}
            deletePost={deletePost(post)}
          />
        </div>
      ))}
      {isLast && data?.hasMore && (
        <div
          onClick={() => loadMore(data.cursor)}
          className="self-center cursor-pointer px-[16px] py-[8px] rounded-[8px] border border-newTableBorder hover:text-textItemFocused hover:bg-boxFocused text-[14px]"
        >
          {t('load_more', 'Load more')}
        </div>
      )}
    </>
  );
};

const SearchPostsContent: FC = () => {
  const t = useT();
  const calendar = useCalendar();
  const [keywords, setKeywords] = useState('');
  const [debouncedKeywords] = useDebounce(keywords.trim(), 300);
  const [customer, setCustomer] = useState(calendar.customer);
  const [selectedChannels, setSelectedChannels] = useState(
    calendar.selectedChannels
  );
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const { mutate } = useSWRConfig();

  const params = useMemo(() => {
    return new URLSearchParams({
      keywords: debouncedKeywords,
      customer: customer || '',
      ...(selectedChannels ? { integrations: selectedChannels.join(',') } : {}),
      ...(startDate
        ? { startDate: newDayjs(startDate).startOf('day').utc().format() }
        : {}),
      ...(endDate
        ? { endDate: newDayjs(endDate).endOf('day').utc().format() }
        : {}),
    }).toString();
  }, [debouncedKeywords, customer, selectedChannels, startDate, endDate]);

  const [paging, setPaging] = useState({ params, cursors: [0] });
  const cursors = paging.params === params ? paging.cursors : [0];
  const loadMore = useCallback(
    (next: number) => setPaging({ params, cursors: [...cursors, next] }),
    [params, cursors]
  );

  const changeCustomer = useCallback((value: string) => {
    setCustomer(value);
    setSelectedChannels(null);
  }, []);

  const onMutate = useCallback(() => {
    setPaging({ params, cursors: [0] });
    mutate(
      (key: string) =>
        typeof key === 'string' && key.startsWith('/posts-search-'),
      undefined,
      { revalidate: true }
    );
  }, [mutate, params]);

  const filterButtons = (
    <>
      <SelectCustomer
        customer={customer as string}
        onChange={changeCustomer}
        integrations={calendar.integrations}
      />
      <SelectChannels />
    </>
  );

  return (
    <CalendarContext.Provider
      value={{
        ...calendar,
        customer,
        selectedChannels,
        setSelectedChannels,
      }}
    >
      <div className="flex flex-col gap-[16px] text-textColor">
        <div className="flex flex-row gap-[8px] items-center">
          <input
            type="text"
            autoFocus={true}
            maxLength={80}
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            placeholder={t(
              'search_posts_placeholder',
              'Search posts by keywords'
            )}
            className="flex-1 min-w-0 h-[44px] px-[14px] rounded-[8px] bg-newBgColorInner border border-newColColor text-[14px] outline-none focus:border-[#612BD3]"
          />
          <div className="hidden mobile:contents">{filterButtons}</div>
        </div>
        <div className="flex flex-row flex-wrap gap-[8px] items-end">
          <div className="contents mobile:hidden">{filterButtons}</div>
          <div className="flex flex-row gap-[8px] mobile:w-full">
            <div className="flex flex-col gap-[6px] mobile:flex-1 mobile:min-w-0">
              <div className="text-[12px] opacity-70">
                {t('search_posts_from', 'From')}
              </div>
              <input
                type="date"
                value={startDate}
                max={endDate || undefined}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full bg-newBgColorInner h-[42px] border border-newTableBorder rounded-[8px] px-[10px] mobile:px-[6px] mobile:text-[13px] text-[14px] text-textColor"
              />
            </div>
            <div className="flex flex-col gap-[6px] mobile:flex-1 mobile:min-w-0">
              <div className="text-[12px] opacity-70">
                {t('search_posts_to', 'To')}
              </div>
              <input
                type="date"
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full bg-newBgColorInner h-[42px] border border-newTableBorder rounded-[8px] px-[10px] mobile:px-[6px] mobile:text-[13px] text-[14px] text-textColor"
              />
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-[10px] max-h-[60vh] overflow-auto -mx-[10px] px-[10px] pb-[2px] scrollbar scrollbar-thumb-fifth scrollbar-track-newBgColor">
          {debouncedKeywords.length < 2 ? (
            <div className="text-textColor/50 text-center py-[20px]">
              {t(
                'search_posts_hint',
                'Type at least 2 characters to search your posts'
              )}
            </div>
          ) : (
            cursors.map((cursor, index) => (
              <SearchPostsPage
                key={cursor}
                params={params}
                cursor={cursor}
                isLast={index === cursors.length - 1}
                onMutate={onMutate}
                loadMore={loadMore}
              />
            ))
          )}
        </div>
      </div>
    </CalendarContext.Provider>
  );
};

export const SearchPostsModal: FC<{ calendar: any }> = ({ calendar }) => {
  return (
    <CalendarContext.Provider value={calendar}>
      <DNDProvider>
        <SearchPostsContent />
      </DNDProvider>
    </CalendarContext.Provider>
  );
};
