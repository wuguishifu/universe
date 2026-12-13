import { useState } from 'react';
import {
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { type SignInFields, useSignInFlow } from '@libs/web-auth/sign-in-flow';

import { useColors } from '../modules/theme';
import { Button, TextField } from '../modules/ui/ui';

/**
 * memories-web's sign-in steps (`@libs/web-auth/sign-in-flow`): sign in, sign up for an invited
 * email, verify it with a code, and reset a forgotten password. Once a session exists, the root
 * layout moves on by itself.
 */
export default function SignInScreen() {
  const colors = useColors();
  const flow = useSignInFlow({ onSignedIn: () => undefined });
  const { step, copy, sentTo, pending, error, goTo } = flow;

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: colors.background }]}
    >
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={[styles.brand, { color: colors.muted }]}>Memories</Text>
          <Text style={[styles.title, { color: colors.text }]}>
            {copy.title}
          </Text>
          <Text style={[styles.description, { color: colors.muted }]}>
            {copy.description}
            {sentTo && (
              <Text style={{ color: colors.text, fontWeight: '600' }}>
                {' '}
                {sentTo}.
              </Text>
            )}
          </Text>
          {/* Keyed by step so each step starts with empty fields. */}
          <StepForm
            key={step.kind}
            kind={step.kind}
            submitTitle={copy.submit}
            pending={pending}
            onSubmit={(fields) => void flow.submit(fields)}
          />
          {error && (
            <Text
              accessibilityRole="alert"
              style={[styles.error, { color: colors.danger }]}
            >
              {error}
            </Text>
          )}
          <View style={styles.links}>
            {step.kind === 'signIn' ? (
              <>
                <Button
                  variant="plain"
                  title="First time? Create your account"
                  onPress={() => goTo({ kind: 'signUp' })}
                />
                <Button
                  variant="plain"
                  title="Forgot your password?"
                  onPress={() => goTo({ kind: 'forgot' })}
                />
              </>
            ) : (
              <Button
                variant="plain"
                title="Back to sign in"
                onPress={() => goTo({ kind: 'signIn' })}
              />
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function StepForm({
  kind,
  submitTitle,
  pending,
  onSubmit,
}: {
  kind: ReturnType<typeof useSignInFlow>['step']['kind'];
  submitTitle: string;
  pending: boolean;
  onSubmit: (fields: SignInFields) => void;
}) {
  const [fields, setFields] = useState<SignInFields>({});
  const set = (name: keyof SignInFields) => (value: string) =>
    setFields((current) => ({ ...current, [name]: value }));
  const submit = () => onSubmit(fields);
  const asksEmail = kind === 'signIn' || kind === 'signUp' || kind === 'forgot';
  const asksPassword = kind === 'signIn' || kind === 'signUp';
  const asksCode = kind === 'verify' || kind === 'reset';

  return (
    <View style={styles.form}>
      {asksEmail && (
        <TextField
          label="Email"
          value={fields.email ?? ''}
          onChangeText={set('email')}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          keyboardType="email-address"
          textContentType="username"
          returnKeyType={asksPassword ? 'next' : 'go'}
          onSubmitEditing={asksPassword ? undefined : submit}
        />
      )}
      {asksPassword && (
        <TextField
          label="Password"
          value={fields.password ?? ''}
          onChangeText={set('password')}
          secureTextEntry
          textContentType={kind === 'signUp' ? 'newPassword' : 'password'}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
      )}
      {asksCode && (
        <TextField
          label="Code"
          value={fields.code ?? ''}
          onChangeText={set('code')}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
        />
      )}
      {kind === 'reset' && (
        <TextField
          label="New password"
          value={fields.newPassword ?? ''}
          onChangeText={set('newPassword')}
          secureTextEntry
          textContentType="newPassword"
          returnKeyType="go"
          onSubmitEditing={submit}
        />
      )}
      <Button title={submitTitle} pending={pending} onPress={submit} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
    gap: 8,
  },
  brand: {
    fontSize: 15,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  title: { fontSize: 28, fontWeight: '700' },
  description: { fontSize: 15, lineHeight: 21, marginBottom: 16 },
  form: { gap: 16 },
  error: { fontSize: 15, marginTop: 8 },
  links: { marginTop: 16, alignItems: 'center' },
});
