'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

// Sign-out (R7): one POST to /sign-out, which deletes the server session and
// clears the cookie, then the sign-in page. Fail closed: the browser leaves
// the module frame only after the server has answered 204, so a failed
// request never looks like a completed sign-out.

export function SignOutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch('/sign-out', {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (response.status === 204) {
        router.push('/sign-in');
        return;
      }
      setError(`HTTP_${response.status}`);
    } catch {
      setError('NETWORK');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {error && (
        <span role="alert" className="text-xs text-destructive">
          Sign-out failed: <code>{error}</code>
        </span>
      )}
      <Button
        variant="outline"
        size="sm"
        onClick={handleClick}
        disabled={pending}
      >
        {pending ? 'Signing out…' : 'Sign out'}
      </Button>
    </div>
  );
}
