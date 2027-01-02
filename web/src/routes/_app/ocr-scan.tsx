import { OCR_LINK_CODE_RE } from '@shared/ocr-link';
import { createFileRoute } from '@tanstack/react-router';
import { requirePermission } from '@/modules/auth/permissions';
import { OcrScanPage } from '@/modules/countrylock/components/ocr/ocr-scan-page';

export const Route = createFileRoute('/_app/ocr-scan')({
  validateSearch: (search: Record<string, unknown>): { code?: string } =>
    typeof search.code === 'string' && OCR_LINK_CODE_RE.test(search.code)
      ? { code: search.code }
      : {},
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'countrylock', 'view'),
  component: OcrScanRoute,
});

function OcrScanRoute() {
  const { code } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <OcrScanPage code={code} onCodeUsed={() => void navigate({ search: {}, replace: true })} />
  );
}
