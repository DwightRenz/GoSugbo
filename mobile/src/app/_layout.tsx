import { useEffect } from "react";
import { DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import {
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { CallProvider } from "@/context/CallContext";

void SplashScreen.preventAutoHideAsync();

function RootNavigator() {
  const { isAuthenticated, loading, user } = useAuth();
  const isRider = user?.role === "rider";

  useEffect(() => {
    if (!loading) void SplashScreen.hideAsync();
  }, [loading]);

  if (loading) return null;

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: "#F8F3EB" },
      }}>
      <Stack.Protected guard={isAuthenticated}>
        <Stack.Screen name="home" />
        <Stack.Screen name="chat" />
        <Stack.Screen name="call" />
      </Stack.Protected>

      <Stack.Protected guard={isAuthenticated && !isRider}>
        <Stack.Screen name="book-ride" />
        <Stack.Screen name="ride-tracking" />
        <Stack.Screen name="my-rides" />
        <Stack.Screen name="place-order" />
        <Stack.Screen name="my-orders" />
        <Stack.Screen name="order-detail" />
      </Stack.Protected>

      <Stack.Protected guard={isAuthenticated && isRider}>
        <Stack.Screen name="rider-earnings" />
      </Stack.Protected>

      <Stack.Protected guard={!isAuthenticated}>
        <Stack.Screen name="index" />
        <Stack.Screen name="login" />
        <Stack.Screen name="signup" />
        <Stack.Screen name="rider-login" />
        <Stack.Screen name="rider-signup" />
        <Stack.Screen name="otp" />
        <Stack.Screen name="verify-email" />
        <Stack.Screen name="forgot-password" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <ThemeProvider value={DefaultTheme}>
        <StatusBar style="dark" />
        <AuthProvider>
          <CallProvider>
            <RootNavigator />
          </CallProvider>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
