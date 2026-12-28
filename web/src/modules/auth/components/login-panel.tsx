import { APP_BRIDGE_VERSION } from '@countrylock/bridge-contract';
import type { AuthErrorCode, MeDto } from '@shared/contract';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useState } from 'react';
import type { MeState } from '@/app/boot';
import { APP_CREATOR, loadServerInfo } from '@/app/shell/app-info';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { getBridge } from '@/lib/platform';
import { loadAccessRequestEmail, sendAccessRequest } from '../access-request';
import { AccessRequestOffer } from './access-request-offer';
import { DesktopLoginAction } from './desktop-login-action';
import { GoogleLogo } from './google-logo';

export interface LoginPanelProps {
  loginUrl: string;
  authError: AuthErrorCode | null;
  authErrorEmail: string | null;
  /** Boot gagal karena server tak terjangkau (hanya bermakna di desktop). */
  serverUnreachable?: boolean;
  /** Desktop: memuat ulang `me` setelah login (bawaan `loadMeState`). */
  loadMeState?: () => Promise<MeState>;
  /** Desktop: dipanggil setelah login berhasil dan `me` termuat. */
  onDesktopSignedIn?: (me: MeDto) => void;
  /** Pojok kanan atas kartu (saklar tema). */
  headerAction?: ReactNode;
  children?: ReactNode;
}

function LoginFooter() {
  const [version, setVersion] = useState('');
  const [desktopVersion, setDesktopVersion] = useState('');
  useEffect(() => {
    let alive = true;
    const bridge = getBridge();
    if (bridge && bridge.version >= APP_BRIDGE_VERSION) {
      bridge.app.version().then(
        (value) => alive && setDesktopVersion(value),
        () => undefined,
      );
    }
    loadServerInfo().then(
      (info) => alive && setVersion(info.version),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);
  return (
    <CardFooter className="justify-center text-xs text-muted-foreground">
      {version ? `Versi ${desktopVersion ? 'server ' : ''}${version} · ` : ''}
      {desktopVersion ? `Desktop ${desktopVersion} · ` : ''}Dibuat oleh {APP_CREATOR}
    </CardFooter>
  );
}

export function LoginPanel({
  loginUrl,
  authError,
  authErrorEmail,
  serverUnreachable = false,
  loadMeState,
  onDesktopSignedIn,
  headerAction,
  children,
}: LoginPanelProps) {
  // Di aplikasi desktop login lewat jembatan (browser sistem), bukan tautan `/auth/login`.
  const bridge = getBridge();
  const [requestEmail, setRequestEmail] = useState<string | null>(null);
  const denied = !bridge && authError === 'NOT_WHITELISTED';
  useEffect(() => {
    if (denied) void loadAccessRequestEmail().then(setRequestEmail);
  }, [denied]);
  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <img src="/favicon.svg" alt="" className="mb-1 size-12 rounded-lg" />
        {headerAction ? <CardAction>{headerAction}</CardAction> : null}
        <CardTitle>QC App</CardTitle>
        <CardDescription>Masuk dengan akun Google yang sudah terdaftar.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {requestEmail ? (
          <AccessRequestOffer email={requestEmail} send={sendAccessRequest} />
        ) : authError === 'NOT_WHITELISTED' ? (
          <Alert color="destructive" icon={false}>
            <AlertTitle>Email belum terdaftar</AlertTitle>
            <AlertDescription>
              {authErrorEmail
                ? `Email ${authErrorEmail} belum terdaftar.`
                : 'Email Anda belum terdaftar.'}{' '}
              Hubungi admin untuk mendapatkan akses.
            </AlertDescription>
          </Alert>
        ) : null}
        {authError === 'LOGIN_FAILED' ? (
          <Alert color="destructive" icon={false}>
            <AlertTitle>Login gagal</AlertTitle>
            <AlertDescription>Silakan coba lagi.</AlertDescription>
          </Alert>
        ) : null}
        {bridge && serverUnreachable ? (
          <Alert color="destructive" icon={false}>
            <AlertTitle>Tidak dapat terhubung ke server</AlertTitle>
            <AlertDescription>
              Periksa koneksi internet Anda. Country Lock tetap dapat dipakai tanpa server.
            </AlertDescription>
          </Alert>
        ) : null}
        {bridge ? (
          <DesktopLoginAction
            bridge={bridge}
            loadMeState={loadMeState}
            onSignedIn={onDesktopSignedIn}
          />
        ) : (
          <>
            <Button asChild className="w-full">
              <a href={loginUrl}>
                <GoogleLogo />
                Masuk dengan Google
              </a>
            </Button>
            {/* Alurnya login Google yang sama: email harus terbukti dulu, baru permintaan bisa dikirim. */}
            <Button asChild variant="ghost" color="primary" className="w-full">
              <a href={loginUrl}>Request akses</a>
            </Button>
          </>
        )}
        {bridge ? (
          <Button asChild variant="outline" color="primary" className="w-full">
            <Link to="/country-lock">Buka Country Lock</Link>
          </Button>
        ) : null}
        {children}
      </CardContent>
      <LoginFooter />
    </Card>
  );
}
