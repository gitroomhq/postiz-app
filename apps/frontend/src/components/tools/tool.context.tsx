import { createContext, useContext } from 'react';

export const ToolsContext = createContext<any>({
  identifier: '',
  name: '',
  description: '',
  total: 0,
  customFields: [],
  interval: 'once' as 'once' | 'month',
  available: false,
});

export interface DefaultValues {
  title: string;
  description: string;
}

export const useTools = (): {
  identifier: string;
  name: string;
  description: string;
  total: number;
  interval: 'once' | 'month';
  available: boolean,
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
} => {
  return useContext(ToolsContext);
};
