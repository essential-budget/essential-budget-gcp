import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ThemeDataRawSchema } from './theme.schema';

describe('ThemeDataRawSchema AI output bounds', () => {
  it('bounds generated colors, fonts, and palette length', () => {
    const schema = z.toJSONSchema(ThemeDataRawSchema) as {
      properties: {
        light: {
          properties: {
            colors: {
              properties: {
                primary: { maxLength: number };
                palette: { minItems: number; maxItems: number };
              };
            };
            typography: {
              properties: { heading: { maxLength: number } };
            };
          };
        };
      };
    };
    const light = schema.properties.light.properties;
    expect(light.colors.properties.primary.maxLength).toBe(32);
    expect(light.colors.properties.palette).toMatchObject({
      minItems: 8,
      maxItems: 12,
    });
    expect(light.typography.properties.heading.maxLength).toBe(100);
  });
});
