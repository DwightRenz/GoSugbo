import { useCallback } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useMyOrders } from "@/hooks/use-my-orders";
import { formatPeso } from "@/lib/format";
import type { OrderStatus, OrderSummary } from "@/types/order";

const foodIcon = require("../../../assets/home/Food.png");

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

const ACTIVE: OrderStatus[] = [
  "pending",
  "confirmed",
  "preparing",
  "ready_for_pickup",
  "picked_up",
  "in_transit",
];

function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function OrderCard({ order }: { order: OrderSummary }) {
  const isActive = ACTIVE.includes(order.status);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        router.push(`/order-detail?orderId=${order.id}`)
      }
      style={({ pressed }) => [
        styles.card,
        isActive && styles.activeCard,
        pressed && styles.pressed,
      ]}>
      <View style={styles.cardHeader}>
        <Text style={[styles.status, isActive && styles.activeStatus]}>
          {STATUS_LABEL[order.status]}
        </Text>
        <Text style={styles.date}>{formatDate(order.placedAt)}</Text>
      </View>
      <Text style={styles.orderCode}>{order.orderCode}</Text>
      <View style={styles.cardFooter}>
        <Text style={styles.total}>{formatPeso(order.totalAmount)}</Text>
        <Text style={styles.payment}>
          {order.paymentStatus === "paid" ? "Paid" : "Payment pending"}
        </Text>
      </View>
    </Pressable>
  );
}

export default function MyOrdersScreen() {
  const { orders, loading, refreshing, error, refresh, verifyPayments } =
    useMyOrders();

  // Keep the list fresh while it is on screen — deliveries are updated by the
  // rider on a different device. The detail screen also polls and listens on
  // STOMP; this covers the list itself.
  useFocusEffect(
    useCallback(() => {
      // PayMongo redirects back here after checkout; reconcile pending payments
      // before the fresh list fetch so the paid status is visible immediately.
      void verifyPayments().finally(() => refresh(true));
      const timer = setInterval(() => refresh(true), 15000);
      return () => clearInterval(timer);
    }, [refresh, verifyPayments]),
  );
  const active = orders.filter((o) => ACTIVE.includes(o.status));
  const past = orders.filter((o) => !ACTIVE.includes(o.status));

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/home")
            }
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={styles.headerButton}>
            <Text style={styles.backArrow}>‹</Text>
          </Pressable>
          <Text style={styles.headerTitle}>My orders</Text>
          <Pressable
            onPress={() => router.push("/place-order")}
            accessibilityRole="button"
            accessibilityLabel="Place an order"
            style={styles.headerButton}>
            <Text style={styles.addIcon}>+</Text>
          </Pressable>
        </View>

        {loading && orders.length === 0 ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#4C1C24" />
            <Text style={styles.centerText}>Loading your orders…</Text>
          </View>
        ) : error ? (
          <View style={styles.center}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => refresh()} style={styles.retryButton}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.content,
              orders.length === 0 && styles.centeredContent,
            ]}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => refresh()}
                tintColor="#4C1C24"
              />
            }>
            {orders.length === 0 ? (
              <View style={styles.emptyBox}>
                <Image
                  source={foodIcon}
                  style={styles.emptyIcon}
                  tintColor="#922E34"
                  resizeMode="contain"
                  accessible={false}
                />
                <Text style={styles.emptyText}>No orders yet.</Text>
                <Pressable
                  onPress={() => router.push("/place-order")}
                  accessibilityRole="button"
                  style={styles.orderButton}>
                  <Text style={styles.orderButtonText}>Place an order</Text>
                </Pressable>
              </View>
            ) : (
              <>
                {active.length > 0 && (
                  <>
                    <Text style={styles.sectionTitle}>Active orders</Text>
                    {active.map((order) => (
                      <OrderCard key={order.id} order={order} />
                    ))}
                  </>
                )}
                <Text style={styles.sectionTitle}>Order history</Text>
                {past.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyText}>No past orders yet.</Text>
                  </View>
                ) : (
                  past.map((order) => (
                    <OrderCard key={order.id} order={order} />
                  ))
                )}
              </>
            )}
          </ScrollView>
        )}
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
  addIcon: { fontSize: 28, color: "#922E34", lineHeight: 30 },
  headerTitle: {
    flex: 1,
    color: "#4C1C24",
    fontSize: 18,
    fontWeight: "700",
    marginLeft: 2,
  },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 20, paddingBottom: 24, gap: 10 },
  centeredContent: { flexGrow: 1, justifyContent: "center" },
  sectionTitle: {
    color: "#4C1C24",
    fontSize: 14,
    fontWeight: "800",
    marginTop: 10,
    marginBottom: 4,
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 15,
    borderWidth: 1,
    borderColor: "#E3CFB9",
    padding: 14,
    gap: 8,
  },
  activeCard: { borderColor: "#922E34", borderWidth: 2 },
  pressed: { opacity: 0.8 },
  cardHeader: { flexDirection: "row", justifyContent: "space-between" },
  status: { color: "#88766E", fontSize: 12, fontWeight: "700" },
  activeStatus: { color: "#922E34" },
  date: { color: "#88766E", fontSize: 11 },
  orderCode: { color: "#4C1C24", fontSize: 14, fontWeight: "600" },
  cardFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  total: { color: "#26734D", fontSize: 14, fontWeight: "800" },
  payment: { color: "#88766E", fontSize: 11 },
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
  emptyBox: { alignItems: "center", paddingVertical: 30, gap: 12 },
  emptyIcon: { width: 56, height: 56 },
  emptyText: { color: "#88766E", fontSize: 13 },
  orderButton: {
    minHeight: 44,
    paddingHorizontal: 22,
    borderRadius: 12,
    backgroundColor: "#922E34",
    alignItems: "center",
    justifyContent: "center",
  },
  orderButtonText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
});
