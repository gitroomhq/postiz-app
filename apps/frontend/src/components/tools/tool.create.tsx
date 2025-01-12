'use client';

import { useTools } from '@gitroom/frontend/components/tools/tool.context';
import {
  MediaComponent,
  MultiMediaComponent,
} from '@gitroom/frontend/components/media/media.component';
import { Input } from '@gitroom/react/form/input';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { array, object, string } from 'yup';
import { FormProvider, useForm } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { usePathname, useRouter } from 'next/navigation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

export const ToolCreate = () => {
  const tool = useTools();
  const fetch = useFetch();
  const toast = useToaster();
  const path = usePathname();
  const { replace } = useRouter();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!tool.available) {
      replace(path.split('/').slice(0, -1).join('/'));
    }
  }, []);

  const validation = useMemo(() => {
    return object({
      ...tool.customFields.reduce(
        (acc, p) => ({
          ...acc,
          [p.key]:
            p.type.type === 'text'
              ? string().required().min(p.type.min).max(p.type.max)
              : array().required().min(p.type.min).max(p.type.max),
        }),
        {}
      ),
    }) as any;
  }, [tool]);

  const form = useForm({
    resolver: yupResolver(validation),
  });

  const submit = useCallback(
    async (values: any) => {
      setLoading(true);
      await fetch(`/tools/${tool.identifier}`, {
        method: 'POST',
        body: JSON.stringify({ settings: values }),
      });

      toast.show('Tool is being processed we will notify you once its ready', 'success');
      replace(path.split('/').slice(0, -1).join('/'));
    },
    [tool, replace, path]
  );

  const changeImage = useCallback(
    (p: any) => (value: any) => {
      form.setValue(p.key, value.target.value);
    },
    []
  );

  return (
    <FormProvider {...form}>
      <form
        onSubmit={form.handleSubmit(submit)}
        className="flex flex-1 flex-col"
      >
        <div className="flex flex-1 flex-col gap-[10px]">
          {tool.customFields.map((p) => (
            <div
              key={p.key}
              className="bg-customColor48 p-[16px] gap-[16px] flex flex-col"
            >
              <div>{p.type.title}</div>
              <div className="text-[12px]">{p.type.description}</div>
              {p.type.type === 'images' ? (
                <div className="editor gap-[2px] flex flex-col">
                  <MultiMediaComponent
                    type="image"
                    hideAiMedia={true}
                    hideDesignMedia={true}
                    text=""
                    name={p.key}
                    onChange={changeImage(p)}
                    description=""
                    label=""
                  />
                  <div className="!text-red-400 text-[12px]">
                    {form?.formState?.errors?.[p.key]?.message as string}
                  </div>
                </div>
              ) : p.type.type === 'text' ? (
                <Input label="" type="text" {...form.register(p.key)} />
              ) : (
                <></>
              )}
            </div>
          ))}
          <div>
            <Button type="submit" loading={loading}>Create</Button>
          </div>
        </div>
      </form>
    </FormProvider>
  );
};
