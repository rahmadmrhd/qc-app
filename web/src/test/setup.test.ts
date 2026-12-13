import { getConfig } from '@testing-library/react';
import { Toaster } from 'sonner';
import { describe, expect, test } from 'vitest';

describe('setup tes web', () => {
  test('stylesheet yang disuntikkan sonner saat diimpor tidak tinggal di jsdom', () => {
    expect(Toaster).toBeDefined();
    expect(document.styleSheets).toHaveLength(0);
  });

  test('findBy* dan waitFor tidak memakai batas bawaan 1 detik', () => {
    expect(getConfig().asyncUtilTimeout).toBe(5000);
  });
});
