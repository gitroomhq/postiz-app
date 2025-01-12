import { ToolsInterface } from '@gitroom/nestjs-libraries/tools/tools.interface';
import { Replicate } from '@gitroom/nestjs-libraries/replicate/replicate';
import { Injectable } from '@nestjs/common';

@Injectable()
export class PortraitTool implements ToolsInterface {
  constructor(private _replicateService: Replicate) {}
  description = 'Generate a portrait of a person with every scheduled post';
  name = 'Portrait Tool';
  identifier = 'portraits';
  backProcess = true;
  customFields = [
    {
      key: 'name',
      label: 'Name',
      defaultValue: [],
      type: {
        title: 'Name',
        type: 'text' as const,
        description: 'Name your portrait model',
        min: 3,
        max: 20,
      },
    },
    {
      key: 'images',
      label: 'Images',
      defaultValue: [],
      type: {
        title: 'Images list',
        type: 'images' as const,
        mimeTypes: ['image/jpeg', 'image/png'],
        description: 'Load images',
        min: 7,
        max: 10,
      },
    },
  ];

  generate(prompt: string, data: any): Promise<any> {
    return this._replicateService.generate(
      prompt,
      data.data.diffusers_lora_file.url
    );
  }

  async process(
    id: string,
    orgId: string,
    data: any,
    webhook: string
  ): Promise<any> {
    return await this._replicateService.start(
      id,
      orgId,
      data.images.map((p: any) => p.path)
    );
  }
}
