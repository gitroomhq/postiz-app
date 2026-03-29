import { thirdPartyWrapper } from '@gitroom/frontend/components/third-parties/third-party.wrapper';
import { useThirdPartySubmit } from '@gitroom/frontend/components/third-parties/third-party.function';
import { useThirdParty } from '@gitroom/frontend/components/third-parties/third-party.media';
import { useForm, FormProvider, SubmitHandler } from 'react-hook-form';
import { Textarea } from '@gitroom/react/form/textarea';
import { Button } from '@gitroom/react/form/button';
import { useCallback } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { object, string } from 'zod';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';

const ReelfarmProviderComponent = () => {
  const thirdParty = useThirdParty();
  const send = useThirdPartySubmit();

  const form = useForm({
    values: {
      additional_context: '',
    },
    mode: 'all',
    resolver: zodResolver(
      object({
        additional_context: string().min(
          10,
          'Prompt must be at least 10 characters long'
        ),
      })
    ),
  });

  const submit: SubmitHandler<{ additional_context: string }> = useCallback(
    async (params) => {
      thirdParty.onChange(await send(params));
      thirdParty.close();
    },
    []
  );

  return (
    <div>
      {form.formState.isSubmitting && (
        <div className="fixed left-0 top-0 w-full leading-[50px] pt-[200px] h-screen bg-black/90 z-50 flex flex-col justify-center items-center text-center text-3xl">
          Generating your slideshow video, this may take a minute...
          <br />
          DO NOT CLOSE THIS WINDOW!
          <br />
          <LoadingComponent width={200} height={200} />
        </div>
      )}

      <FormProvider {...form}>
        <form
          onSubmit={form.handleSubmit(submit)}
          className="w-full flex flex-col gap-[10px]"
        >
          <div className="text-lg mb-1">Slideshow Prompt</div>
          <div className="text-[13px] text-textColor/60 mb-2">
            Describe your slideshow: topic, number of slides, tone, font sizes,
            text styles, and any other details. ReelFarm&apos;s AI will generate
            the content and render it into a video.
          </div>
          <Textarea
            label=""
            {...form.register('additional_context')}
            className="min-h-[150px]"
          />

          <Button type="submit">Generate Slideshow Video</Button>
        </form>
      </FormProvider>
    </div>
  );
};

export default thirdPartyWrapper('reelfarm', ReelfarmProviderComponent);
