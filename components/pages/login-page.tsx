'use client';

import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Center } from '@astryxdesign/core/Center';
import { Divider } from '@astryxdesign/core/Divider';
import { Link } from '@astryxdesign/core/Link';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import { authClient } from '../../src/lib/auth-client';

type AuthMode = 'login' | 'signup';

export function LoginPage() {
  const showToast = useToast();
  const { data: session, isPending: isSessionPending } =
    authClient.useSession();

  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [passwordError, setPasswordError] = useState<string | undefined>(
    undefined,
  );
  const [confirmError, setConfirmError] = useState<string | undefined>(
    undefined,
  );

  const clearErrors = () => {
    setEmailError(undefined);
    setPasswordError(undefined);
    setConfirmError(undefined);
  };

  const handleModeChange = (nextMode: string) => {
    if (nextMode === 'login' || nextMode === 'signup') {
      setMode(nextMode);
      clearErrors();
    }
  };

  const handleSubmit = async () => {
    clearErrors();

    let hasError = false;
    if (!email.trim() || !email.includes('@')) {
      setEmailError('Enter a valid email address.');
      hasError = true;
    }
    if (password.length < 8) {
      setPasswordError('Password must be at least 8 characters.');
      hasError = true;
    }
    if (mode === 'signup' && password !== confirmPassword) {
      setConfirmError('Passwords do not match.');
      hasError = true;
    }

    if (hasError) {
      return;
    }

    setIsLoading(true);
    try {
      if (mode === 'login') {
        const { data, error } = await authClient.signIn.email({
          email,
          password,
        });
        if (error) {
          setPasswordError(error.message ?? 'Invalid email or password.');
          return;
        }
        const role = (data?.user as { role?: string } | undefined)?.role;
        window.location.assign(role === 'admin' ? '/app/dashboard' : '/');
      } else {
        const { data, error } = await authClient.signUp.email({
          email,
          password,
          name: name.trim() || email.split('@')[0],
        });
        if (error) {
          setEmailError(error.message ?? 'Could not create account.');
          return;
        }
        const role = (data?.user as { role?: string } | undefined)?.role;
        window.location.assign(role === 'admin' ? '/app/dashboard' : '/');
      }
    } catch {
      showToast({
        body: 'Authentication request failed. Please try again.',
        type: 'error',
        uniqueID: 'auth-error',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setIsGoogleLoading(true);
    try {
      const { error } = await authClient.signIn.social({
        provider: 'google',
        callbackURL: '/',
      });
      if (error) {
        showToast({
          body: error.message ?? 'Google sign-in failed.',
          type: 'error',
          uniqueID: 'auth-google-error',
        });
      }
    } catch {
      showToast({
        body: 'Could not start Google sign-in.',
        type: 'error',
        uniqueID: 'auth-google-error',
      });
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const handleSignOut = async () => {
    setIsLoading(true);
    try {
      await authClient.signOut();
      showToast({
        body: 'Signed out',
        uniqueID: 'auth-signout',
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (!isSessionPending && session?.user) {
    const isAdmin =
      (session.user as { role?: string } | undefined)?.role === 'admin';
    return (
      <Center role="main" axis="both" minHeight="100dvh" padding={6}>
        <VStack gap={4} hAlign="center" width="100%" maxWidth={400}>
          <Card padding={8} width="100%" elevation="low">
            <VStack gap={4} hAlign="stretch">
              <VStack gap={1} hAlign="center">
                <Heading level={2} accessibilityLevel={1}>
                  Signed in
                </Heading>
                <Text type="body" color="secondary" size="sm">
                  {session.user.name || session.user.email}
                </Text>
                <Text type="supporting" color="secondary">
                  {session.user.email}
                </Text>
              </VStack>
              <Button
                label={isAdmin ? 'Go to Dashboard' : 'Go to Home'}
                href={isAdmin ? '/app/dashboard' : '/'}
                variant="primary"
                size="lg"
              />
              <Button
                label="Sign out"
                variant="secondary"
                size="lg"
                isLoading={isLoading}
                onClick={handleSignOut}
              />
            </VStack>
          </Card>
        </VStack>
      </Center>
    );
  }

  return (
    <Center role="main" axis="both" minHeight="100dvh" padding={6}>
      <VStack gap={4} hAlign="center" width="100%" maxWidth={400}>
        <Card padding={8} width="100%" elevation="low">
          <VStack gap={4} hAlign="stretch">
            <VStack gap={1} hAlign="center">
              <Heading level={2} accessibilityLevel={1}>
                {mode === 'login' ? 'Welcome back' : 'Create an account'}
              </Heading>
              <Text type="body" color="secondary" size="sm">
                {mode === 'login'
                  ? 'Sign in to book your futsal court'
                  : 'Create an account to book your futsal court'}
              </Text>
            </VStack>

            <SegmentedControl
              label="Authentication mode"
              layout="fill"
              value={mode}
              onChange={handleModeChange}
            >
              <SegmentedControlItem value="login" label="Log in" />
              <SegmentedControlItem value="signup" label="Sign up" />
            </SegmentedControl>

            <VStack gap={3}>
              {mode === 'signup' && (
                <TextInput
                  label="Full name"
                  type="text"
                  placeholder="Alex Morgan"
                  value={name}
                  onChange={setName}
                  size="lg"
                />
              )}

              <TextInput
                label="Email"
                type="email"
                placeholder="name@company.com"
                value={email}
                onChange={(value: string) => {
                  setEmail(value);
                  setEmailError(undefined);
                }}
                size="lg"
                status={
                  emailError ? { type: 'error', message: emailError } : undefined
                }
              />

              <VStack gap={1}>
                <TextInput
                  label="Password"
                  type="password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(value: string) => {
                    setPassword(value);
                    setPasswordError(undefined);
                  }}
                  size="lg"
                  status={
                    passwordError
                      ? { type: 'error', message: passwordError }
                      : undefined
                  }
                />
                {mode === 'login' && (
                  <VStack hAlign="end">
                    <Link
                      href="#forgot-password"
                      size="sm"
                      color="secondary"
                      type="supporting"
                      onClick={(e) => {
                        e.preventDefault();
                        showToast({
                          body: 'Password reset link would be sent here',
                          uniqueID: 'auth-forgot-password',
                        });
                      }}
                    >
                      Forgot password?
                    </Link>
                  </VStack>
                )}
              </VStack>

              {mode === 'signup' && (
                <TextInput
                  label="Confirm password"
                  type="password"
                  placeholder="Confirm your password"
                  value={confirmPassword}
                  onChange={(value: string) => {
                    setConfirmPassword(value);
                    setConfirmError(undefined);
                  }}
                  size="lg"
                  status={
                    confirmError
                      ? { type: 'error', message: confirmError }
                      : undefined
                  }
                />
              )}
            </VStack>

            <Button
              label={mode === 'login' ? 'Log in' : 'Create account'}
              variant="primary"
              size="lg"
              isLoading={isLoading}
              isDisabled={isGoogleLoading}
              onClick={handleSubmit}
            />

            <Divider label="Or continue with" />

            <Button
              label="Continue with Google"
              variant="secondary"
              size="lg"
              isLoading={isGoogleLoading}
              isDisabled={isLoading}
              onClick={handleGoogleLogin}
            />

            <VStack hAlign="center">
              <Text type="supporting" color="secondary">
                {mode === 'login'
                  ? "Don't have an account? "
                  : 'Already have an account? '}
                <Link
                  href={mode === 'login' ? '#signup' : '#login'}
                  type="supporting"
                  onClick={(e) => {
                    e.preventDefault();
                    handleModeChange(mode === 'login' ? 'signup' : 'login');
                  }}
                >
                  {mode === 'login' ? 'Sign up' : 'Log in'}
                </Link>
              </Text>
            </VStack>
          </VStack>
        </Card>

        <VStack hAlign="center" width="100%">
          <Text type="supporting" color="secondary" justify="center">
            By continuing, you agree to our{' '}
            <Link href="#terms" type="supporting">
              Terms of Service
            </Link>{' '}
            and{' '}
            <Link href="#privacy" type="supporting">
              Privacy Policy
            </Link>
            .
          </Text>
        </VStack>
      </VStack>
    </Center>
  );
}
