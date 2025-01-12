export interface DefaultValues {
  title: string;
  description: string;
}
export interface ToolsInterface {
  customFields: {
    key: string;
    label: string;
    defaultValue?: any;
    type: (
      | {
          type: 'images';
          mimeTypes: string[];
          min: number;
          max: number;
        }
      | {
          type: 'text';
          min: number;
          max: number;
        }
    ) &
      DefaultValues;
  }[];
  identifier: string;
  name: string;
  description: string;
  backProcess: boolean;
  generate: (prompt: string, data: any) => Promise<any>;
  process: (
    id: string,
    orgId: string,
    data: any,
    webhookUrl: string
  ) => Promise<any>;
}
