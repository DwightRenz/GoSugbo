import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type AppStateStatus,
} from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError } from "@/lib/api";
import { formatPeso, formatPlace } from "@/lib/format";
import { subscribeToDelivery } from "@/services/trackingService";
import {
  cancelOrder,
  fetchOrder,
  fetchOrderDelivery,
  initiateOrderCheckout,
  verifyOrderCheckout,
} from "@/services/orderService";
import type {
  DeliveryDetail,
  DeliveryStatus,
  OrderDetail,
  OrderStatus,
  PaymentStatus,
  PaymentSummary,
} from "@/types/order";

const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  preparing: "Preparing",
  ready_for_pickup: "Ready for pickup",
  picked_up: "Picked up",
  in_transit: "On the way",
  delivered: "Delivered",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

const DELIVERY_LABEL: Record<DeliveryStatus, string> = {
  assigned: "Finding a rider",
  accepted: "Rider accepted",
  arrived_store: "Rider at the store",
  picked_up: "Order picked up",
  in_transit: "On the way to you",
  arrived_customer: "Rider has arrived",
  completed: "Completed",
  failed: "Delivery failed",
  cancelled: "Delivery cancelled",
};

const STEPS: OrderStatus[] = [
  "pending",
  "confirmed",
  "preparing",
  "ready_for_pickup",
  "picked_up",
  "in_transit",
  "delivered",
];

const ONLINE_METHODS = ["gcash", "maya", "card", "bank_transfer"];

const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  pending: "Pending",
  paid: "Paid",
  failed: "Failed",
  refunded: "Refunded",
};

type VerifiedPayment = { orderId: number; payment: PaymentSummary };

function errorMessage(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.displayMessage : fallback;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

export default function OrderDetailScreen() {
  const params = useLocalSearchParams();
  const rawId = Array.isArray(params.orderId) ? params.orderId[0] : params.orderId;
  const orderId = Number(rawId);

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [delivery, setDelivery] = useState<DeliveryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState<"cancel" | "pay" | null>(null);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const verifiedPaymentRef = useRef<VerifiedPayment | null>(null);
  const awaitingCheckoutRef = useRef(false);
  const mountedRef = useRef(true);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setNonce((n) => n + 1);
  }, []);

  const invalidId = !Number.isFinite(orderId) || orderId <= 0;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    verifiedPaymentRef.current = null;
  }, [orderId]);

  /**
   * PayMongo verification is authoritative after checkout. A fetch started
   * before verification can finish may still return the old pending record,
   * so keep the verified payment on top until the backend catches up.
   */
  const applyOrder = useCallback((detail: OrderDetail): OrderDetail => {
    const verified = verifiedPaymentRef.current;
    if (!verified || verified.orderId !== detail.id) return detail;

    // Once the server reports a final state, stop overriding it.
    if (detail.payment && detail.payment.status !== "pending") {
      verifiedPaymentRef.current = null;
      return detail;
    }
    return { ...detail, payment: verified.payment };
  }, []);

  /** Background refetch that keeps the current UI (and its spinner) intact. */
  const loadLatest = useCallback(async () => {
    if (invalidId) return;
    try {
      const [detail, d] = await Promise.all([
        fetchOrder(orderId),
        fetchOrderDelivery(orderId).catch(() => null),
      ]);
      setOrder(applyOrder(detail));
      setDelivery(d);
    } catch {
      /* Keep the last known state if a background refresh fails. */
    }
  }, [applyOrder, invalidId, orderId]);

  useEffect(() => {
    if (invalidId) return;

    let active = true;
    void Promise.resolve().then(() => {
      if (active) setLoading(true);
    });

    Promise.all([
      fetchOrder(orderId),
      fetchOrderDelivery(orderId).catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) return null;
        return null; // Delivery details are optional; never block order detail.
      }),
    ])
      .then(([detail, d]) => {
        if (!active) return;
        setOrder(applyOrder(detail));
        setDelivery(d);
        setError("");
      })
      .catch((e: unknown) => {
        if (!active) return;
        setError(errorMessage(e, "Could not load this order."));
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      });

    return () => {
      active = false;
    };
  }, [applyOrder, invalidId, orderId, nonce]);

  const verifyPayment = useCallback(async () => {
    if (invalidId) return;
    try {
      const updated = await verifyOrderCheckout(orderId);
      if (updated.payment?.status === "paid") {
        awaitingCheckoutRef.current = false;
        // Keep the override active so a fetch already in flight cannot revert
        // this screen to "pending". The next fresh fetch clears it.
        verifiedPaymentRef.current = { orderId, payment: updated.payment };
        setOrder(updated);
      } else {
        setOrder(applyOrder(updated));
      }
    } catch {
      /* Verification is best-effort; the webhook or the next refresh will
       * reconcile the status if this call fails. */
    }
  }, [applyOrder, invalidId, orderId]);

  const syncAfterReturn = useCallback(async () => {
    if (invalidId) return;
    if (mountedRef.current && awaitingCheckoutRef.current) {
      setCheckingPayment(true);
    }
    try {
      await verifyPayment();
      await loadLatest();
    } finally {
      if (mountedRef.current) setCheckingPayment(false);
    }
  }, [invalidId, loadLatest, verifyPayment]);

  // The rider updates the delivery from another device. Refetch on focus and
  // periodically so the order status never stays stuck on "pending".
  // Also verify payment against PayMongo when the customer returns from
  // checkout (the success_url deep link brings them back to this screen).
  useFocusEffect(
    useCallback(() => {
      if (invalidId) return;
      void syncAfterReturn();
      const timer = setInterval(() => void loadLatest(), 10000);
      return () => clearInterval(timer);
    }, [invalidId, loadLatest, syncAfterReturn]),
  );

  // The PayMongo "Return to merchant" link restores this app while the order
  // screen may still be focused, so useFocusEffect alone is not enough.
  useEffect(() => {
    const onAppStateChange = (state: AppStateStatus) => {
      if (state !== "active" || !awaitingCheckoutRef.current) return;
      // Keep awaitingCheckoutRef until verification actually sees "paid", so
      // a brief active event during browser launch cannot consume the return.
      void syncAfterReturn();
    };
    const subscription = AppState.addEventListener("change", onAppStateChange);
    return () => subscription.remove();
  }, [syncAfterReturn]);

  const deliveryId = delivery?.id ?? null;
  useEffect(() => {
    if (deliveryId == null) return;
    const sub = subscribeToDelivery(deliveryId, {
      onStatus: () => {
        void loadLatest();
      },
    });
    return () => sub.disconnect();
  }, [deliveryId, loadLatest]);

  function handleCancel() {
    if (!order) return;
    Alert.alert(
      "Cancel this order?",
      "The items will be returned to the store's stock.",
      [
        { text: "Keep order", style: "cancel" },
        {
          text: "Cancel order",
          style: "destructive",
          onPress: async () => {
            setBusy("cancel");
            try {
              await cancelOrder(order.id, "Cancelled from the app");
              refresh();
            } catch (e) {
              Alert.alert("Could not cancel", errorMessage(e, "Try again."));
            } finally {
              setBusy(null);
            }
          },
        },
      ],
    );
  }

  async function handlePay() {
    if (!order || busy) return;
    setBusy("pay");
    try {
      const res = await initiateOrderCheckout(
        order.id,
        `mobile://order-detail?orderId=${order.id}`,
        `mobile://my-orders`,
      );
      awaitingCheckoutRef.current = true;
      const canOpen = await Linking.canOpenURL(res.checkoutUrl);
      if (!canOpen) {
        awaitingCheckoutRef.current = false;
        Alert.alert(
          "Cannot open checkout",
          "Your device blocked the payment page. Please try again.",
        );
        return;
      }
      await Linking.openURL(res.checkoutUrl);
    } catch (e) {
      awaitingCheckoutRef.current = false;
      Alert.alert("Payment", errorMessage(e, "Could not start checkout."));
    } finally {
      setBusy(null);
    }
  }

  if (!invalidId && loading && !order) {
    return (
      <SafeAreaView style={styles.screen}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#4C1C24" />
          <Text style={styles.centerText}>Loading your order…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (error || !order) {
    return (
      <SafeAreaView style={styles.screen}>
        <View style={styles.center}>
          <Text style={styles.errorText}>
            {invalidId ?
              "That order could not be found."
            : error || "Order not found."}
          </Text>
          <Pressable
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/my-orders")
            }
            style={styles.retryButton}>
            <Text style={styles.retryText}>Back to orders</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const stepIndex = STEPS.indexOf(order.status);
  const cancelled = order.status === "cancelled" || order.status === "refunded";
  const canCancel = order.status === "pending" || order.status === "confirmed";
  const canPay =
    order.payment?.status === "pending" &&
    !!order.payment &&
    ONLINE_METHODS.includes(order.payment.method);

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/my-orders")
            }
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={styles.headerButton}>
            <Text style={styles.backArrow}>‹</Text>
          </Pressable>
          <Text style={styles.headerTitle}>Order details</Text>
          <View style={styles.headerButton} />
        </View>

        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor="#4C1C24"
            />
          }>
          <View style={styles.statusCard}>
            <Text style={styles.orderCode}>{order.orderCode}</Text>
            <Text style={styles.status}>{STATUS_LABEL[order.status]}</Text>
            <Text style={styles.date}>Placed {formatDate(order.placedAt)}</Text>
          </View>

          {checkingPayment && (
            <View style={styles.checkingPayment}>
              <ActivityIndicator size="small" color="#FFFFFF" />
              <Text style={styles.checkingPaymentText}>Checking payment…</Text>
            </View>
          )}

          {!cancelled && (
            <View style={styles.progressCard}>
              {STEPS.map((step, index) => {
                const done = index <= stepIndex;
                return (
                  <View key={step} style={styles.progressRow}>
                    <View style={[styles.dot, done && styles.dotDone]} />
                    <Text style={[styles.progressText, done && styles.progressDone]}>
                      {STATUS_LABEL[step]}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}

          {delivery && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Pickup & delivery</Text>
              <Row label="Delivery" value={DELIVERY_LABEL[delivery.status]} />
              {delivery.pickup && (
                <>
                  <Row label="Pickup from" value={delivery.pickup.storeName} />
                  <Row
                    label="Store address"
                    value={formatPlace(delivery.pickup, "Store address")}
                  />
                </>
              )}
              {delivery.dropoff && (
                <Row
                  label="Deliver to"
                  value={formatPlace(delivery.dropoff, "Your address")}
                />
              )}
              {delivery.pickupAt && (
                <Row label="Picked up" value={formatDate(delivery.pickupAt)} />
              )}
            </View>
          )}

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Items</Text>
            {order.items.map((item) => (
              <View key={item.id} style={styles.itemRow}>
                <Text style={styles.itemName} numberOfLines={2}>
                  {item.productName}
                </Text>
                <Text style={styles.itemQty}>×{item.quantity}</Text>
                <Text style={styles.itemTotal}>
                  {formatPeso(item.lineTotal)}
                </Text>
              </View>
            ))}
            <View style={styles.divider} />
            <Row label="Subtotal" value={formatPeso(order.subtotal)} />
            <Row label="Delivery fee" value={formatPeso(order.deliveryFee)} />
            <Row label="Discount" value={formatPeso(order.discount)} />
            <View style={styles.divider} />
            <Row label="Total" value={formatPeso(order.totalAmount)} />
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Payment</Text>
            <Row label="Method" value={order.payment?.method ?? "—"} />
            <Row
              label="Status"
              value={
                order.payment ?
                  PAYMENT_STATUS_LABEL[order.payment.status]
                : "No payment record"
              }
            />
            {!!order.notes && <Row label="Note" value={order.notes} />}
          </View>

          <View style={styles.actions}>
            {canPay && (
              <Pressable
                accessibilityRole="button"
                onPress={handlePay}
                disabled={busy !== null}
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed && styles.pressed,
                ]}>
                {busy === "pay" ?
                  <ActivityIndicator color="#FFFFFF" />
                : <Text style={styles.primaryButtonText}>Pay now</Text>}
              </Pressable>
            )}
            {canCancel && (
              <Pressable
                accessibilityRole="button"
                onPress={handleCancel}
                disabled={busy !== null}
                style={({ pressed }) => [
                  styles.secondaryButton,
                  pressed && styles.pressed,
                ]}>
                <Text style={styles.secondaryButtonText}>Cancel order</Text>
              </Pressable>
            )}
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F3E9DB" },
  container: { flex: 1, maxWidth: 480, alignSelf: "center", width: "100%" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  headerButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  backArrow: { fontSize: 32, color: "#4C1C24", lineHeight: 34 },
  headerTitle: {
    flex: 1,
    color: "#4C1C24",
    fontSize: 18,
    fontWeight: "700",
    marginLeft: 2,
  },
  content: { paddingHorizontal: 20, paddingBottom: 32, gap: 12 },
  statusCard: {
    backgroundColor: "#4C1C24",
    borderRadius: 16,
    padding: 18,
    gap: 6,
  },
  orderCode: { color: "#F4EADD", fontSize: 13, fontWeight: "700" },
  status: { color: "#FFFFFF", fontSize: 22, fontWeight: "800" },
  date: { color: "#E3CFB9", fontSize: 12 },
  checkingPayment: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#26734D",
    borderRadius: 12,
    paddingVertical: 10,
  },
  checkingPaymentText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 15,
    borderWidth: 1,
    borderColor: "#E3CFB9",
    padding: 14,
    gap: 10,
  },
  progressCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 15,
    borderWidth: 1,
    borderColor: "#E3CFB9",
    padding: 14,
    gap: 8,
  },
  progressRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: "#D8C3AE",
  },
  dotDone: { backgroundColor: "#26734D", borderColor: "#26734D" },
  progressText: { color: "#88766E", fontSize: 13 },
  progressDone: { color: "#4C1C24", fontWeight: "700" },
  cardTitle: { color: "#4C1C24", fontSize: 15, fontWeight: "800" },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 16 },
  rowLabel: { color: "#88766E", fontSize: 12, flex: 1 },
  rowValue: {
    color: "#4C1C24",
    fontSize: 12,
    fontWeight: "600",
    flex: 1,
    textAlign: "right",
  },
  itemRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  itemName: { color: "#4C1C24", fontSize: 13, flex: 1 },
  itemQty: { color: "#88766E", fontSize: 12 },
  itemTotal: { color: "#26734D", fontSize: 13, fontWeight: "700", minWidth: 74, textAlign: "right" },
  divider: { height: 1, backgroundColor: "#E3CFB9" },
  actions: { gap: 10, paddingTop: 4 },
  primaryButton: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: "#922E34",
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" },
  secondaryButton: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#A92D36",
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonText: { color: "#A92D36", fontSize: 13, fontWeight: "700" },
  pressed: { opacity: 0.8 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingHorizontal: 24,
  },
  centerText: { color: "#4C1C24", fontSize: 13 },
  errorText: { color: "#A92D36", fontSize: 13, textAlign: "center" },
  retryButton: {
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: "#4C1C24",
    alignItems: "center",
    justifyContent: "center",
  },
  retryText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
});
