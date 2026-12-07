import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button, Icon, Screen, TextField } from "@/components/ui";
import { config } from "@/config";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useUpdateMe } from "@/lib/api";
import { authErrorMessage, googleSignInConfigured, useAuth } from "@/lib/auth";
import { errorText } from "@/lib/error-messages";
import { goHome } from "@/lib/mode";
import { showToast } from "@/lib/toast";

type Busy = "google" | "send" | "confirm" | null;

/**
 * Sign in (guide §4.5). Pilot (owner 2026-12-07): Google only, one ink
 * button. Builds with `EXPO_PUBLIC_PHONE_SIGNIN=true` keep the earlier
 * screen: the phone code is the main way (ink), Google the other
 * (outlined). Errors sit under the field they are about.
 */
export default function SignInScreen() {
  const router = useRouter();
  // `mode=business`: the user picked Business mode while anonymous (IDN-08).
  const params = useLocalSearchParams<{ mode?: string }>();
  const toBusiness = params.mode === "business";
  const theme = useTheme();
  const { signInWithGoogle, startPhoneSignIn, confirmPhoneCode } = useAuth();
  const updateMe = useUpdateMe();

  const [phone, setPhone] = useState("+91");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const done = async () => {
    if (toBusiness) {
      try {
        await updateMe.mutateAsync({ preferredMode: "business" });
        goHome("business");
      } catch (e) {
        showToast({
          title: "Signed in, but still in Customer mode",
          message: `${errorText(e)} Switch to Business mode again from Profile.`,
          tone: "warning",
          durationMs: 8000,
        });
        goHome("customer");
      }
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  const onGoogle = async () => {
    setGoogleError(null);
    setBusy("google");
    try {
      if (await signInWithGoogle()) await done();
    } catch (e) {
      setGoogleError(authErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const onSendCode = async () => {
    setPhoneError(null);
    setBusy("send");
    try {
      const autoVerified = await startPhoneSignIn(phone.replace(/[\s-]/g, ""));
      if (autoVerified) {
        await done();
        return;
      }
      setCodeSent(true);
      setCode("");
    } catch (e) {
      setPhoneError(authErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const onConfirm = async () => {
    setPhoneError(null);
    setBusy("confirm");
    try {
      await confirmPhoneCode(code);
      await done();
    } catch (e) {
      setPhoneError(authErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const googleErrorLine = googleError ? (
    <View style={styles.errorLine} accessibilityLiveRegion="polite">
      <Icon name="error" size={18} color="error" />
      <ThemedText type="small" themeColor="error" style={styles.flex}>
        {googleError}
      </ThemedText>
    </View>
  ) : null;

  // Pilot (owner 2026-12-07): Google is the only way in unless the build
  // turns the phone code back on (EXPO_PUBLIC_PHONE_SIGNIN).
  if (!config.phoneSignIn) {
    return (
      <Screen contentStyle={styles.content}>
        {toBusiness ? (
          <Stack.Screen options={{ title: "Sign in for Business mode" }} />
        ) : null}
        <View style={styles.head}>
          <ThemedText type="question" accessibilityRole="header">
            Sign in with Google
          </ThemedText>
          <ThemedText type="body" themeColor="muted">
            {googleSignInConfigured
              ? toBusiness
                ? "Business mode needs an account. Once you're in, the app switches to Business mode for you."
                : "Use your Google account. No password to remember."
              : "Sign-in is not set up in this version of the app."}
          </ThemedText>
        </View>
        {googleSignInConfigured ? (
          <>
            <Button
              title="Continue with Google"
              size="large"
              icon="login"
              onPress={onGoogle}
              loading={busy === "google"}
              disabled={busy !== null}
            />
            {googleErrorLine}
          </>
        ) : null}
      </Screen>
    );
  }

  return (
    <Screen contentStyle={styles.content}>
      {toBusiness ? (
        <Stack.Screen options={{ title: "Sign in for Business mode" }} />
      ) : null}
      <View style={styles.head}>
        <ThemedText type="question" accessibilityRole="header">
          {codeSent ? "Enter the code we sent" : "Sign in with your phone"}
        </ThemedText>
        <ThemedText type="body" themeColor="muted">
          {codeSent
            ? `We sent a 6-digit code by SMS to ${phone}.`
            : toBusiness
              ? "Business mode needs an account. Once you're in, the app switches to Business mode for you."
              : "We send a 6-digit code by SMS. No password to remember."}
        </ThemedText>
      </View>

      {!codeSent ? (
        <>
          <TextField
            label="Phone number"
            value={phone}
            onChangeText={(v) => {
              setPhone(v);
              if (phoneError) setPhoneError(null);
            }}
            placeholder="+91 98765 43210"
            keyboardType="phone-pad"
            autoComplete="tel"
            editable={busy === null}
            error={phoneError}
          />
          <Button
            title="Send code"
            size="large"
            onPress={onSendCode}
            loading={busy === "send"}
            disabled={busy !== null}
          />
        </>
      ) : (
        <>
          <TextField
            label="Code from the SMS"
            value={code}
            onChangeText={(v) => {
              setCode(v);
              if (phoneError) setPhoneError(null);
            }}
            placeholder="6-digit code"
            keyboardType="number-pad"
            autoComplete="sms-otp"
            textContentType="oneTimeCode"
            maxLength={6}
            error={phoneError}
          />
          <Button
            title="Confirm code"
            size="large"
            onPress={onConfirm}
            loading={busy === "confirm"}
            disabled={busy !== null}
          />
          <View style={styles.textActions}>
            <Button
              title="Send it again"
              variant="link"
              onPress={onSendCode}
              loading={busy === "send"}
              disabled={busy !== null}
            />
            <Button
              title="Change number"
              variant="link"
              onPress={() => {
                setCodeSent(false);
                setPhoneError(null);
              }}
              disabled={busy !== null}
            />
          </View>
        </>
      )}

      {googleSignInConfigured ? (
        <>
          <View style={styles.or} accessibilityElementsHidden>
            <View style={[styles.rule, { backgroundColor: theme.outline }]} />
            <ThemedText type="smallStrong" themeColor="muted">
              or
            </ThemedText>
            <View style={[styles.rule, { backgroundColor: theme.outline }]} />
          </View>
          <Button
            title="Continue with Google"
            variant="outlined"
            size="large"
            icon="login"
            onPress={onGoogle}
            loading={busy === "google"}
            disabled={busy !== null}
          />
          {googleErrorLine}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingLeft: Spacing.side, paddingRight: Spacing.side },
  head: { gap: Spacing.two, paddingBottom: Spacing.two },
  or: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    marginVertical: Spacing.one,
  },
  rule: { flex: 1, height: 1 },
  textActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  errorLine: { flexDirection: "row", gap: Spacing.two },
  flex: { flex: 1 },
});
