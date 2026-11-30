import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { useAuth } from "@/context/AuthContext";
import {
  loadNotifications,
  syncPushTokenWithBackend,
} from "@/services/notificationService";
import { routeNotification } from "@/lib/notification-routing";

/**
 * Mount once inside <AuthProvider> (root layout). Handles:
 *   - registering the FCM token on login / on token refresh
 *   - foreground tap routing
 *
 * Push features are gracefully disabled when `expo-notifications` cannot be
 * loaded (e.g. a dev build created before the native module was added).
 */
export function usePushNotifications(): void {
  const { isAuthenticated } = useAuth();
  const registeredFor = useRef<boolean>(false);
  const [notifications, setNotifications] = useState<
    typeof import("expo-notifications") | null
  >(null);

  // Load expo-notifications once (gracefully degraded if the native module
  // is missing, e.g. a dev build created before it was added).
  useEffect(() => {
    let mounted = true;
    loadNotifications().then((mod) => {
      if (mounted) setNotifications(mod);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // 1) Sync token whenever the user becomes authenticated.
  useEffect(() => {
    if (!isAuthenticated) {
      registeredFor.current = false;
      return;
    }
    if (registeredFor.current) return;
    registeredFor.current = true;
    void syncPushTokenWithBackend();
  }, [isAuthenticated]);

  // 2) Token refresh (FCM may rotate the registration token).
  useEffect(() => {
    if (Platform.OS === "web" || !notifications) return;
    const sub = notifications.addPushTokenListener(() => {
      if (isAuthenticated) void syncPushTokenWithBackend();
    });
    return () => sub.remove();
  }, [isAuthenticated, notifications]);

  // 3) Handle taps (foreground + background when the user taps the notification).
  useEffect(() => {
    if (Platform.OS === "web" || !notifications) return;
    const sub = notifications.addNotificationResponseReceivedListener((resp) => {
      routeNotification(resp.notification);
    });
    return () => sub.remove();
  }, [notifications]);
}
