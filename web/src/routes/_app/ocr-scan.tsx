import { createFileRoute } from '@tanstack/react-router';
import { requirePermission } from '@/modules/auth/permissions';
import { OcrScanPage } from '@/modules/countrylock/components/ocr/ocr-scan-page';

export const Route = createFileRoute('/_app/ocr-scan')({
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'countrylock', 'view'),
  component: () => <OcrScanPage />,
});
