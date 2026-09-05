'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { signInWithGoogle } from '@/lib/firebase-client';

function errorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const { code } = error;
    if (typeof code === 'string' && code.length > 0) return code;
  }
  return 'UNKNOWN';
}

export function SignInButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setPending(true);
    setError(null);
    try {
      const result = await signInWithGoogle();
      if (result.status === 204) {
        router.push('/health');
        return;
      }
      setError(result.code ?? `HTTP_${result.status}`);
    } catch (caught) {
      setError(errorCode(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Button onClick={handleClick} disabled={pending} className="w-full">
        {pending ? 'Signing in…' : 'Sign in with Google'}
      </Button>
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            Sign-in failed: <code>{error}</code>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
