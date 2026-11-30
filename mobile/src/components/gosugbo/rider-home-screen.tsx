import { router } from "expo-router";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import { useAuth } from "@/context/AuthContext";
import { useRiderStats } from "@/hooks/use-rider-stats";
import { useAvailableRides } from "@/hooks/use-available-rides";
import { useActiveRide } from "@/hooks/use-active-ride";
import { useAvailableDeliveries } from "@/hooks/use-available-deliveries";
import {
  useActiveDelivery,
  type DeliveryAdvanceStatus,
} from "@/hooks/use-active-delivery";
import {
  useDeliveryLocationPush,
  useRiderLocationPush,
} from "@/hooks/use-rider-location-push";
import CallButton from "./call-button";
import {
  fetchMyRiderProfile,
  setAvailability,
  uploadRiderProfilePicture,
  updateRiderProfile,
  type RiderProfile,
} from "@/services/riderService";
import LogoutButton from "./logout-button";
import RiderAvatar from "./rider-avatar";
import ChatButton from "./chat-button";

const ink = "#621B28";
const images = {
  ride: require("../../../assets/home/Motorcycle.png"),
  food: require("../../../assets/home/Food.png"),
  pin: require("../../../assets/home/map-pin.png"),
  receipt: require("../../../assets/home/orders-pin.png"),
  profile: require("../../../assets/home/profile-pin.png"),
};
type IconName = keyof typeof images | "home" | "calendar" | "coins" | "star";

const VEHICLE_TYPES = [
  "motorcycle",
  "tricycle",
  "bicycle",
  "car",
  "van",
  "truck",
];

function Icon({ name, white = false }: { name: IconName; white?: boolean }) {
  const color = white ? "#FFFFFF" : ink;
  if (name === "coins")
    return (
      <View style={s.coins}>
        {[0, 1, 2].map((n) => (
          <View key={n} style={[s.coin, { top: n * 6, borderColor: color }]} />
        ))}
      </View>
    );
  if (name === "calendar")
    return (
      <View style={[s.calendar, { borderColor: color }]}>
        <View style={[s.calendarLine, { backgroundColor: color }]} />
        <View style={[s.calendarRing, { left: 5, backgroundColor: color }]} />
        <View style={[s.calendarRing, { right: 5, backgroundColor: color }]} />
      </View>
    );
  if (name === "home" || name === "star")
    return (
      <Text style={[s.symbol, { color }]}>{name === "home" ? "⌂" : "☆"}</Text>
    );
  return (
    <Image
      source={images[name]}
      style={[s.icon, { tintColor: color }]}
      resizeMode="contain"
      accessible={false}
    />
  );
}

const shortcuts = [
  {
    title: "Find Rides",
    detail: "Accept nearby bookings",
    icon: "pin",
    color: "#F4DCD5",
    arrow: "#A35050",
  },
  {
    title: "Earnings",
    detail: "View your income & history",
    icon: "receipt",
    color: "#F8DBB9",
    arrow: "#CD8748",
  },
  {
    title: "My Schedule",
    detail: "Set your availability",
    icon: "calendar",
    color: "#F3E7DA",
    arrow: "#CD967A",
  },
  {
    title: "My Account",
    detail: "Vehicle, documents & profile",
    icon: "profile",
    color: "#F4D6D0",
    arrow: "#A35050",
  },
] as const;

const tabs = [
  { title: "Home", icon: "home" },
  { title: "Trips", icon: "receipt" },
  { title: "Earnings", icon: "coins" },
  { title: "Profile", icon: "profile" },
] as const;

function money(amount: number | null) {
  if (amount == null) return "—";
  return `₱${amount.toFixed(2)}`;
}

const NEXT_ACTION: Record<
  string,
  { label: string; status: "arrived_pickup" | "in_progress" | "completed" }
> = {
  accepted: { label: "I've arrived", status: "arrived_pickup" },
  arrived_pickup: { label: "Start trip", status: "in_progress" },
  in_progress: { label: "Complete trip", status: "completed" },
};

const NEXT_DELIVERY_ACTION: Record<
  string,
  { label: string; status: DeliveryAdvanceStatus }
> = {
  assigned: { label: "Accept assignment", status: "accepted" },
  accepted: { label: "At the store", status: "arrived_store" },
  arrived_store: { label: "Picked up order", status: "picked_up" },
  picked_up: { label: "Start delivery", status: "in_transit" },
  in_transit: { label: "At the customer", status: "arrived_customer" },
  arrived_customer: { label: "Complete delivery", status: "completed" },
};

const DELIVERY_TITLE: Record<string, string> = {
  assigned: "Delivery assigned",
  accepted: "Delivery accepted",
  arrived_store: "At the store",
  picked_up: "Order picked up",
  in_transit: "Delivery in progress",
  arrived_customer: "At the customer",
  completed: "Delivered",
  failed: "Delivery failed",
  cancelled: "Delivery cancelled",
};

const CHAT_ENABLED: ReadonlyArray<string> = [
  "accepted",
  "arrived_pickup",
  "in_progress",
  "completed",
];

type TaskOffer = {
  key: string;
  kind: "ride" | "delivery";
  label: string;
  from: string;
  to: string;
  fare: number | null;
  accepting: boolean;
  onAccept: () => Promise<void>;
};

export default function RiderHomeScreen() {
  const { user } = useAuth();
  const { stats, loading, refreshing, refresh } = useRiderStats();
  const [online, setOnline] = useState(false);
  const [togglingOnline, setTogglingOnline] = useState(false);
  const [panel, setPanel] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);

  const [riderProfile, setRiderProfile] = useState<RiderProfile | null>(null);
  const [profileImage, setProfileImage] = useState<string | null>(
    user?.profileImage ?? null,
  );
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // --- Edit Modal State ---
  const [editField, setEditField] = useState<
    "vehicleType" | "plateNumber" | null
  >(null);
  const [editValue, setEditValue] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  // ------------------------

  // The rider has one active task at a time: a ride OR a food delivery.
  const active = useActiveRide(online);
  const activeDelivery = useActiveDelivery(online);
  const hasActiveTask = !!active.ride || !!activeDelivery.delivery;
  // Wait until both active-task checks finish so we never show an offer the
  // rider cannot accept while a job is already running.
  const canShowOffers =
    online && !hasActiveTask && !active.loading && !activeDelivery.loading;
  const board = useAvailableRides(canShowOffers);
  const deliveryBoard = useAvailableDeliveries(canShowOffers);

  useRiderLocationPush(
    active.ride?.rideId ?? null,
    active.ride?.status ?? null,
  );
  useDeliveryLocationPush(
    activeDelivery.delivery?.id ?? null,
    activeDelivery.delivery?.status ?? null,
  );

  useEffect(() => {
    let alive = true;
    fetchMyRiderProfile()
      .then((p) => {
        if (!alive) return;
        setOnline(p.available);
        setProfileImage(p.profileImage ?? null);
        setRiderProfile(p);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  function openFeature(feature: string) {
    if (feature === "Earnings") {
      router.push("/rider-earnings");
      return;
    }
    setPanel(feature === "Home" ? null : feature);
  }

  async function onToggleOnline(next: boolean) {
    if (togglingOnline) return;
    setTogglingOnline(true);
    const previous = online;
    setOnline(next);
    try {
      const profile = await setAvailability(next);
      setOnline(profile.available);
      setRiderProfile(profile);
    } catch (e: any) {
      setOnline(previous);
      Alert.alert(
        "Availability",
        e?.message ?? "Could not update availability.",
      );
    } finally {
      setTogglingOnline(false);
    }
  }

  async function onChangeAvatar() {
    if (uploadingAvatar) return;
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        "Permission needed",
        "Allow photo access to choose a profile picture.",
      );
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (picked.canceled || picked.assets.length === 0) return;

    const asset = picked.assets[0];
    setUploadingAvatar(true);
    try {
      const updated = await uploadRiderProfilePicture({
        uri: asset.uri,
        mimeType: asset.mimeType ?? "image/jpeg",
        fileName: asset.fileName ?? "profile.jpg",
      });
      setProfileImage(updated.profileImage ?? null);
      setRiderProfile(updated);
    } catch (e: any) {
      Alert.alert(
        "Could not upload picture",
        e?.message ?? "Please try again.",
      );
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleSaveEdit() {
    if (!editField || !riderProfile) return;
    setSavingEdit(true);
    try {
      const updated = await updateRiderProfile({
        [editField]: editValue.trim(),
      });
      setRiderProfile(updated);
      setEditField(null);
    } catch (e: any) {
      Alert.alert("Update failed", e?.message ?? "Could not save changes.");
    } finally {
      setSavingEdit(false);
    }
  }

  function openEdit(
    field: "vehicleType" | "plateNumber",
    currentValue: string,
  ) {
    setEditField(field);
    setEditValue(currentValue);
  }

  function guardOneTask(): boolean {
    if (hasActiveTask) {
      Alert.alert(
        "Finish your current task",
        "Complete or cancel your active job before accepting another one.",
      );
      return false;
    }
    return true;
  }

  async function onAcceptRide() {
    if (!guardOneTask()) return;
    const assigned = await board.accept();
    if (!assigned) {
      if (board.error) Alert.alert("Could not accept ride", board.error);
      return;
    }
    active.seed(assigned);
    deliveryBoard.refresh();
  }

  async function onAcceptDelivery() {
    if (!guardOneTask()) return;
    const assigned = await deliveryBoard.accept();
    if (!assigned) {
      if (deliveryBoard.error)
        Alert.alert("Could not accept order", deliveryBoard.error);
      return;
    }
    activeDelivery.seed(assigned);
    board.refresh();
  }

  async function onAdvanceRide() {
    if (!active.ride) return;
    const action = NEXT_ACTION[active.ride.status];
    if (!action) return;
    const updated = await active.advance(action.status);
    if (!updated) {
      if (active.error) Alert.alert("Ride update failed", active.error);
      return;
    }
    if (updated.status === "completed") {
      refresh();
      board.refresh();
      deliveryBoard.refresh();
    }
  }

  async function onAdvanceDelivery() {
    if (!activeDelivery.delivery) return;
    const action = NEXT_DELIVERY_ACTION[activeDelivery.delivery.status];
    if (!action) return;
    const updated = await activeDelivery.advance(action.status);
    if (!updated) {
      if (activeDelivery.error)
        Alert.alert("Delivery update failed", activeDelivery.error);
      return;
    }
    if (updated.status === "completed") {
      refresh();
      board.refresh();
      deliveryBoard.refresh();
    }
  }

  function onRefresh() {
    refresh();
    active.refresh();
    activeDelivery.refresh();
    board.refresh();
    deliveryBoard.refresh();
  }

  const activeRide = active.ride;
  const activeDeliveryOrder = activeDelivery.delivery;
  const availableRide = board.ride;
  const availableDelivery = deliveryBoard.order;

  const rideAction = activeRide ? NEXT_ACTION[activeRide.status] : null;
  const deliveryAction = activeDeliveryOrder ?
    NEXT_DELIVERY_ACTION[activeDeliveryOrder.status]
  : null;
  const activeTitle =
    activeRide ?
      activeRide.status === "accepted" ? "Ride Accepted"
      : activeRide.status === "arrived_pickup" ? "At pickup"
      : activeRide.status === "in_progress" ? "Trip in progress"
      : "Active ride"
    : activeDeliveryOrder ?
      DELIVERY_TITLE[activeDeliveryOrder.status] ?? "Active delivery"
    : null;
  const activeRoute =
    activeRide ?
      {
        from: activeRide.pickup?.line1 ?? activeRide.pickup?.city ?? "Pickup",
        to:
          activeRide.dropoff?.city ??
          activeRide.dropoff?.line1 ??
          "Destination",
        fare: activeRide.fareAmount,
      }
    : activeDeliveryOrder ?
      {
        from:
          activeDeliveryOrder.pickup?.storeName ??
          activeDeliveryOrder.pickup?.line1 ??
          activeDeliveryOrder.pickup?.city ??
          "Store",
        to:
          activeDeliveryOrder.dropoff?.label ??
          activeDeliveryOrder.dropoff?.line1 ??
          activeDeliveryOrder.dropoff?.city ??
          "Customer",
        fare: activeDeliveryOrder.deliveryFee ?? activeDeliveryOrder.orderTotal,
      }
    : null;

  // Offers are hidden entirely while a task is active — one job at a time.
  const offers: TaskOffer[] = [];
  if (!hasActiveTask && availableRide) {
    offers.push({
      key: "ride",
      kind: "ride",
      label: "Ride request",
      from:
        availableRide.pickup?.line1 ?? availableRide.pickup?.city ?? "Pickup",
      to: availableRide.dropoffCity ?? "Destination",
      fare: availableRide.estimatedFare,
      accepting: board.accepting,
      onAccept: onAcceptRide,
    });
  }
  if (!hasActiveTask && availableDelivery) {
    offers.push({
      key: "delivery",
      kind: "delivery",
      label: "Food delivery",
      from:
        availableDelivery.pickup?.storeName ??
        availableDelivery.pickup?.line1 ??
        availableDelivery.pickup?.city ??
        "Store",
      to: availableDelivery.dropoffCity ?? "Customer",
      fare: availableDelivery.deliveryFee,
      accepting: deliveryBoard.accepting,
      onAccept: onAcceptDelivery,
    });
  }

  const loadingOffers =
    !hasActiveTask &&
    offers.length === 0 &&
    (board.loading || deliveryBoard.loading);
  const taskError =
    board.error || deliveryBoard.error || active.error || activeDelivery.error;
  const busy =
    active.updating ||
    activeDelivery.updating ||
    board.accepting ||
    deliveryBoard.accepting;

  const tripsValue = loading ? "…" : String(stats?.todayTrips ?? 0);
  const earningsValue =
    loading ? "…" : `₱${(stats?.todayEarnings ?? 0).toFixed(0)}`;
  const ratingValue = (() => {
    if (loading) return "…";
    const avg = stats?.ratingAvg ?? 0;
    const count = stats?.ratingCount ?? 0;
    if (!count || avg <= 0) return "—";
    return `${avg.toFixed(1)} ★`;
  })();
  const ratingSubLabel =
    !stats || stats.ratingCount === 0 ?
      "No ratings yet"
    : `${stats.ratingCount} rating${stats.ratingCount === 1 ? "" : "s"}`;
  const initials =
    `${user?.firstName?.[0] ?? ""}${user?.lastName?.[0] ?? ""}`.toUpperCase() ||
    "R";

  return (
    <SafeAreaView style={s.screen}>
      <View style={s.container}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={s.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={ink}
            />
          }>
          {/* ... (Header, Greeting, Stats, Grid remain unchanged) ... */}
          <View style={s.header}>
            <View style={s.brandRow}>
              <Text style={s.logo}>GoSugbo·</Text>
              <View style={s.badge}>
                <View style={s.badgeIcon}>
                  <Icon name="ride" />
                </View>
                <Text style={s.badgeText}>Rider</Text>
              </View>
            </View>
            <View style={s.onlineControl}>
              <View
                style={[
                  s.dot,
                  { backgroundColor: online ? "#10AF72" : "#A18C81" },
                ]}
              />
              <Text style={s.onlineText}>{online ? "Online" : "Offline"}</Text>
              <Switch
                accessibilityLabel="Available for ride requests"
                value={online}
                onValueChange={onToggleOnline}
                disabled={togglingOnline}
                trackColor={{ false: "#D8CBC4", true: ink }}
                thumbColor="#FFFFFF"
              />
            </View>
          </View>
          <Image
            source={require("../../../assets/auth/cebu-header.png")}
            style={s.bridge}
            resizeMode="cover"
            accessible={false}
          />
          <Text style={s.greeting}>
            Maayong adlaw, {user?.firstName ?? "Rider"}!
          </Text>
          <Text style={s.subtitle}>
            {online ? "Ready to take a trip?" : "Go online when you’re ready."}
          </Text>
          <View style={s.stats}>
            {[
              {
                icon: "ride" as const,
                label: "Today’s Trips",
                value: tripsValue,
              },
              {
                icon: "coins" as const,
                label: "Today’s Earnings",
                value: earningsValue,
              },
              { icon: "star" as const, label: "Rating", value: ratingValue },
            ].map((item, index) => (
              <View
                key={item.label}
                style={[s.stat, index > 0 && s.statBorder]}>
                <View style={s.statIcon}>
                  <Icon name={item.icon} white />
                </View>
                <Text style={s.statLabel}>{item.label}</Text>
                <Text style={s.statValue}>{item.value}</Text>
              </View>
            ))}
          </View>
          <Text style={s.ratingNote}>
            Rating: {ratingValue}
            {stats && stats.ratingCount > 0 ? ` · ${ratingSubLabel}` : ""}
          </Text>
          <View style={s.grid}>
            {shortcuts.map((item) => (
              <Pressable
                key={item.title}
                accessibilityRole="button"
                onPress={() => openFeature(item.title)}
                style={({ pressed }) => [
                  s.card,
                  { backgroundColor: item.color },
                  pressed && s.pressed,
                ]}>
                <View style={s.iconTile}>
                  <Icon name={item.icon} />
                </View>
                <Text style={s.cardTitle}>{item.title}</Text>
                <Text style={s.cardDetail}>{item.detail}</Text>
                <View style={[s.arrowCircle, { backgroundColor: item.arrow }]}>
                  <Text style={s.arrow}>→</Text>
                </View>
              </Pressable>
            ))}
          </View>
          <View style={s.sectionHeader}>
            <Text style={s.sectionTitle}>Current Task</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPanel("Trips")}
              style={s.viewAll}>
              <Text style={s.viewAllText}>View all ›</Text>
            </Pressable>
          </View>
          {(activeRide || activeDeliveryOrder) && activeTitle && activeRoute ? (
            <View style={s.request}>
              <View style={s.requestIcon}>
                <Icon name={activeDeliveryOrder ? "food" : "ride"} />
              </View>
              <View style={s.requestDetails}>
                <Text style={s.kindBadge}>
                  {activeDeliveryOrder ? "Food delivery" : "Ride"}
                </Text>
                <Text style={s.requestTitle}>{activeTitle}</Text>
                <View style={s.routeRow}>
                  <View style={s.pickupDot} />
                  <Text style={s.routeText}>{activeRoute.from}</Text>
                </View>
                <View style={s.routeConnector} />
                <View style={s.routeRow}>
                  <View style={s.destinationDot} />
                  <Text style={s.routeText}>{activeRoute.to}</Text>
                </View>
                <Text style={s.fareText}>Fare: {money(activeRoute.fare)}</Text>
              </View>
              {activeRide && CHAT_ENABLED.includes(activeRide.status) && (
                <View style={s.chatRow}>
                  <ChatButton
                    rideId={activeRide.rideId}
                    title={activeRide.customer?.fullName ?? "Customer"}
                    label="Message customer"
                  />
                  <CallButton
                    rideId={activeRide.rideId}
                    title={activeRide.customer?.fullName ?? "Customer"}
                    label="Call customer"
                  />
                </View>
              )}
              {(rideAction || deliveryAction) && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={activeRide ? onAdvanceRide : onAdvanceDelivery}
                  style={({ pressed }) => [
                    s.accept,
                    busy && s.disabled,
                    pressed && s.pressed,
                  ]}>
                  {busy ?
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  : <Text style={s.acceptText}>
                      {(activeRide ? rideAction : deliveryAction)?.label}
                    </Text>}
                </Pressable>
              )}
            </View>
          ) : offers.length > 0 ? (
            <View style={s.offerList}>
              {offers.map((offer) => (
                <View key={offer.key} style={s.request}>
                  <View style={s.requestIcon}>
                    <Icon name={offer.kind === "delivery" ? "food" : "ride"} />
                  </View>
                  <View style={s.requestDetails}>
                    <Text style={s.kindBadge}>{offer.label}</Text>
                    <Text style={s.requestTitle}>New request</Text>
                    <View style={s.routeRow}>
                      <View style={s.pickupDot} />
                      <Text style={s.routeText}>{offer.from}</Text>
                    </View>
                    <View style={s.routeConnector} />
                    <View style={s.routeRow}>
                      <View style={s.destinationDot} />
                      <Text style={s.routeText}>{offer.to}</Text>
                    </View>
                    {offer.fare != null && (
                      <Text style={s.fareText}>Fare: {money(offer.fare)}</Text>
                    )}
                    {!online && (
                      <Text style={s.offlineNote}>
                        Go online to accept this task.
                      </Text>
                    )}
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Accept ${offer.label}`}
                    disabled={!online || busy || offer.accepting}
                    onPress={offer.onAccept}
                    style={({ pressed }) => [
                      s.accept,
                      (!online || busy || offer.accepting) && s.disabled,
                      pressed && s.pressed,
                    ]}>
                    {offer.accepting ?
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    : <Text style={s.acceptText}>Accept</Text>}
                  </Pressable>
                </View>
              ))}
            </View>
          ) : (
            <View style={s.request}>
              <View style={s.requestIcon}>
                <Icon name="ride" />
              </View>
              <View style={s.requestDetails}>
                <Text style={s.requestTitle}>No Requests</Text>
                {loadingOffers ?
                  <View style={s.loadingRow}>
                    <ActivityIndicator size="small" color={ink} />
                    <Text style={s.loadingText}>
                      Checking for rides and orders…
                    </Text>
                  </View>
                : <Text style={s.emptyText}>
                    {taskError ||
                      (online ?
                        "No open rides or food orders. Pull to refresh."
                      : "Go online to see ride and food delivery requests.")}
                  </Text>
                }
              </View>
            </View>
          )}
          <Text style={s.demo}>
            Live trips, earnings, requests, ride flow, tracking & ratings
          </Text>
        </ScrollView>

        <View style={s.navigation} accessibilityRole="tablist">
          {tabs.map((tab) => (
            <Pressable
              key={tab.title}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab.title === "Home" }}
              onPress={() => openFeature(tab.title)}
              style={s.tab}>
              <View style={[s.tabIcon, tab.title === "Home" && s.activeTab]}>
                <Icon name={tab.icon} />
              </View>
              <Text style={[s.tabLabel, tab.title === "Home" && s.activeLabel]}>
                {tab.title}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* --- PROFILE MODAL --- */}
      <Modal
        visible={panel !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setPanel(null)}>
        <View style={s.modalBackdrop}>
          <SafeAreaView style={s.sheet}>
            <View style={s.sectionHeader}>
              <Text style={s.sectionTitle}>
                {panel === "Profile" ? "My Account" : panel}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close panel"
                onPress={() => setPanel(null)}
                style={s.viewAll}>
                <Text style={s.viewAllText}>Close</Text>
              </Pressable>
            </View>

            {panel === "Profile" || panel === "My Account" ?
              <>
                <View style={s.avatarRow}>
                  <RiderAvatar
                    uri={profileImage}
                    initials={initials}
                    size={96}
                    onPress={onChangeAvatar}
                    disabled={uploadingAvatar}
                  />
                  <View style={s.avatarMeta}>
                    <Text style={s.avatarName}>
                      {user?.firstName ?? "Rider"} {user?.lastName ?? ""}
                    </Text>
                    <Text style={s.avatarEmail}>{user?.email ?? ""}</Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={onChangeAvatar}
                      disabled={uploadingAvatar}
                      style={({ pressed }) => [
                        s.changePhotoBtn,
                        uploadingAvatar && s.disabled,
                        pressed && s.pressed,
                      ]}>
                      {uploadingAvatar ?
                        <ActivityIndicator size="small" color={ink} />
                      : <Text style={s.changePhotoText}>Change picture</Text>}
                    </Pressable>
                  </View>
                </View>

                <View style={s.profileDetails}>
                  {/* --- VEHICLE TYPE --- */}
                  <View style={s.detailRow}>
                    <Text style={s.detailLabel}>Vehicle Type</Text>
                    <View style={s.detailValueRow}>
                      <Text style={s.detailValue}>
                        {riderProfile?.vehicleType ?
                          riderProfile.vehicleType.charAt(0).toUpperCase() +
                          riderProfile.vehicleType.slice(1)
                        : "Not set"}
                      </Text>
                      <Pressable
                        onPress={() =>
                          openEdit(
                            "vehicleType",
                            riderProfile?.vehicleType ?? "motorcycle",
                          )
                        }
                        style={s.editBtn}>
                        <Text style={s.editBtnText}>Edit</Text>
                      </Pressable>
                    </View>
                  </View>

                  {/* --- PLATE NUMBER --- */}
                  <View style={s.detailRow}>
                    <Text style={s.detailLabel}>Plate Number</Text>
                    <View style={s.detailValueRow}>
                      <Text style={s.detailValue}>
                        {riderProfile?.plateNumber || "Not set"}
                      </Text>
                      <Pressable
                        onPress={() =>
                          openEdit(
                            "plateNumber",
                            riderProfile?.plateNumber ?? "",
                          )
                        }
                        style={s.editBtn}>
                        <Text style={s.editBtnText}>Edit</Text>
                      </Pressable>
                    </View>
                  </View>

                  {/* --- READ ONLY STATS --- */}
                  <View style={s.detailRow}>
                    <Text style={s.detailLabel}>Total Deliveries</Text>
                    <Text style={s.detailValue}>
                      {riderProfile?.totalDeliveries ?? 0}
                    </Text>
                  </View>
                  <View style={s.detailRow}>
                    <Text style={s.detailLabel}>Rating</Text>
                    <Text style={s.detailValue}>
                      {riderProfile?.ratingAvg ?
                        `${riderProfile.ratingAvg.toFixed(1)} ★ (${riderProfile.ratingCount})`
                      : "No ratings"}
                    </Text>
                  </View>
                </View>

                <View style={s.logout}>
                  <LogoutButton />
                </View>
              </>
            : panel === "Earnings" ?
              <Text style={s.sheetText}>
                Today’s earnings: ₱{(stats?.todayEarnings ?? 0).toFixed(2)} from{" "}
                {stats?.todayTrips ?? 0} trips.
              </Text>
            : panel === "My Schedule" ?
              <>
                <Text style={s.sheetText}>
                  Set your availability for today.
                </Text>
                <View style={s.availability}>
                  <Text style={s.sheetText}>Available today</Text>
                  <Switch
                    accessibilityLabel="Available today"
                    value={available}
                    onValueChange={setAvailable}
                    trackColor={{ true: ink, false: "#D8CBC4" }}
                  />
                </View>
              </>
            : <Text style={s.sheetText}>Ride details will appear here.</Text>}
          </SafeAreaView>
        </View>
      </Modal>

      {/* --- EDIT MODAL --- */}
      <Modal
        visible={editField !== null}
        animationType="fade"
        transparent
        onRequestClose={() => setEditField(null)}>
        <View style={s.modalBackdrop}>
          <View style={s.editSheet}>
            <Text style={s.editTitle}>
              {editField === "vehicleType" ?
                "Edit Vehicle Type"
              : "Edit Plate Number"}
            </Text>

            {editField === "vehicleType" ?
              <View style={s.optionsList}>
                {VEHICLE_TYPES.map((type) => (
                  <Pressable
                    key={type}
                    onPress={() => setEditValue(type)}
                    style={[
                      s.optionBtn,
                      editValue === type && s.optionBtnActive,
                    ]}>
                    <Text
                      style={[
                        s.optionText,
                        editValue === type && s.optionTextActive,
                      ]}>
                      {type.charAt(0).toUpperCase() + type.slice(1)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            : <TextInput
                style={s.editInput}
                value={editValue}
                onChangeText={setEditValue}
                autoCapitalize="characters"
                autoFocus
                placeholder="e.g. ABC 1234"
                placeholderTextColor="#B0A093"
              />
            }

            <View style={s.editActions}>
              <Pressable onPress={() => setEditField(null)} style={s.cancelBtn}>
                <Text style={s.cancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={handleSaveEdit}
                disabled={savingEdit}
                style={s.saveBtn}>
                {savingEdit ?
                  <ActivityIndicator size="small" color="#FFF" />
                : <Text style={s.saveBtnText}>Save</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  // ... (Your existing styles remain here, just adding the new Edit Modal styles at the bottom) ...
  screen: { flex: 1, backgroundColor: "#FFF3E9" },
  container: { flex: 1, width: "100%", maxWidth: 520, alignSelf: "center" },
  content: { paddingHorizontal: 18, paddingTop: 18, paddingBottom: 22 },
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    zIndex: 1,
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  logo: {
    fontSize: 28,
    fontWeight: "900",
    color: "#AA3838",
    letterSpacing: -1,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#FBE0C4",
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 24,
  },
  badgeIcon: {
    width: 21,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: ink, fontWeight: "700", fontSize: 12 },
  onlineControl: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#FFFFFF",
    borderRadius: 28,
    paddingLeft: 10,
    paddingRight: 4,
    minHeight: 44,
  },
  onlineText: { color: ink, fontSize: 12 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  bridge: {
    height: 85,
    width: "100%",
    opacity: 0.7,
    marginTop: 8,
    borderRadius: 8,
  },
  greeting: {
    color: ink,
    fontWeight: "800",
    fontSize: 27,
    letterSpacing: -0.8,
    marginTop: 4,
  },
  subtitle: { color: "#8B766B", fontSize: 16, marginTop: 7, marginBottom: 24 },
  stats: {
    flexDirection: "row",
    backgroundColor: "#702832",
    borderRadius: 20,
    paddingVertical: 18,
    marginBottom: 8,
  },
  stat: { flex: 1, alignItems: "center", paddingHorizontal: 4 },
  statBorder: { borderLeftWidth: 1, borderLeftColor: "#BC8B7A" },
  statIcon: {
    width: 32,
    height: 31,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  statLabel: { color: "#FFF7F2", fontSize: 11, textAlign: "center" },
  statValue: {
    color: "#FFFFFF",
    fontSize: 26,
    fontWeight: "800",
    marginTop: 6,
  },
  ratingNote: {
    color: "#8B766B",
    fontSize: 11,
    textAlign: "right",
    marginBottom: 12,
    paddingRight: 4,
  },
  icon: { width: "100%", height: "100%", maxWidth: 30, maxHeight: 30 },
  symbol: { fontSize: 36, lineHeight: 39 },
  coins: { width: 29, height: 30 },
  coin: {
    position: "absolute",
    width: 26,
    height: 15,
    borderRadius: 13,
    borderWidth: 2,
    backgroundColor: "transparent",
  },
  calendar: { width: 27, height: 27, borderWidth: 2, borderRadius: 4 },
  calendarLine: { height: 2, marginTop: 7 },
  calendarRing: {
    position: "absolute",
    width: 3,
    height: 8,
    top: -5,
    borderRadius: 2,
  },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  card: {
    width: "48%",
    flexGrow: 1,
    minHeight: 160,
    borderRadius: 20,
    padding: 15,
    paddingBottom: 42,
    boxShadow: "0 4px 9px rgba(100, 48, 30, 0.04)",
  },
  iconTile: {
    width: 43,
    height: 43,
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 9,
  },
  cardTitle: {
    color: "#4E111A",
    fontWeight: "800",
    fontSize: 18,
    letterSpacing: -0.5,
  },
  cardDetail: { color: "#6C5144", fontSize: 13, lineHeight: 18, marginTop: 5 },
  arrowCircle: {
    position: "absolute",
    bottom: 13,
    right: 13,
    width: 29,
    height: 29,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  arrow: { color: "#FFFFFF", fontSize: 25, lineHeight: 28 },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 19,
    marginBottom: 8,
    gap: 8,
  },
  sectionTitle: { color: "#4E111A", fontSize: 21, fontWeight: "800" },
  viewAll: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  viewAllText: { color: ink, fontWeight: "700", fontSize: 14 },
  request: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 14,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
    boxShadow: "0 4px 12px rgba(100, 48, 30, 0.06)",
  },
  requestIcon: {
    width: 43,
    height: 43,
    backgroundColor: "#FBEBD9",
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  offerList: { gap: 10 },
  kindBadge: {
    alignSelf: "flex-start",
    backgroundColor: "#FBEBD9",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 6,
    color: ink,
    fontSize: 11,
    fontWeight: "700",
  },
  requestDetails: { flex: 1, minWidth: 158 },
  requestTitle: {
    color: "#4E111A",
    fontWeight: "800",
    fontSize: 16,
    marginBottom: 10,
  },
  routeRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  pickupDot: {
    width: 8,
    height: 8,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: "#CA957B",
  },
  destinationDot: {
    width: 8,
    height: 8,
    borderRadius: 5,
    backgroundColor: "#C95E4D",
  },
  routeText: { flex: 1, color: ink, fontSize: 12, lineHeight: 17 },
  routeConnector: {
    height: 9,
    borderLeftWidth: 1,
    borderStyle: "dashed",
    borderColor: "#C8A597",
    marginLeft: 3,
  },
  fareText: { fontSize: 12, color: "#087C35", fontWeight: "700", marginTop: 8 },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  loadingText: { color: "#8B766B", fontSize: 12 },
  emptyText: { color: "#8B766B", fontSize: 12, lineHeight: 17 },
  accept: {
    backgroundColor: "#702832",
    borderRadius: 25,
    paddingHorizontal: 22,
    minHeight: 44,
    justifyContent: "center",
    marginLeft: "auto",
  },
  acceptText: { color: "#FFFFFF", fontWeight: "700", fontSize: 16 },
  offlineNote: { fontSize: 11, color: "#8B766B", marginTop: 8 },
  chatRow: {
    width: "100%",
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 2,
  },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.75 },
  demo: { fontSize: 10, textAlign: "center", color: "#9A8175", marginTop: 14 },
  navigation: {
    flexDirection: "row",
    backgroundColor: "#FFFFFF",
    borderRadius: 25,
    paddingVertical: 9,
  },
  tab: { flex: 1, alignItems: "center", minHeight: 56 },
  tabIcon: {
    height: 35,
    width: 65,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 23,
    opacity: 0.55,
  },
  activeTab: { backgroundColor: "#FBEBD9", opacity: 1 },
  tabLabel: { fontSize: 12, color: "#9A8980", marginTop: 5 },
  activeLabel: { color: ink, fontWeight: "700" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "#2E101766",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: "#FFF3E9",
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    padding: 24,
    minHeight: 280,
  },
  sheetText: { color: ink, fontSize: 15, lineHeight: 24 },
  availability: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 20,
  },
  logout: { height: 80, marginTop: 16 },
  avatarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    marginTop: 6,
  },
  avatarMeta: { flex: 1, minWidth: 0 },
  avatarName: { color: ink, fontSize: 17, fontWeight: "800" },
  avatarEmail: { color: "#8B766B", fontSize: 13, marginTop: 2 },
  changePhotoBtn: {
    alignSelf: "flex-start",
    marginTop: 10,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: ink,
    alignItems: "center",
    justifyContent: "center",
  },
  changePhotoText: { color: ink, fontSize: 13, fontWeight: "700" },
  profileDetails: {
    marginTop: 20,
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#F2DFD2",
  },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#F9ECE4",
  },
  detailLabel: { color: "#8B766B", fontSize: 14 },
  detailValueRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  detailValue: { color: ink, fontSize: 14, fontWeight: "600" },
  editBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: "#FBEBD9",
    borderRadius: 8,
  },
  editBtnText: { color: ink, fontSize: 12, fontWeight: "700" },

  // --- NEW: Edit Modal Styles ---
  editSheet: {
    backgroundColor: "#FFFFFF",
    marginHorizontal: 24,
    marginBottom: "auto",
    marginTop: "auto",
    borderRadius: 20,
    padding: 24,
    width: "90%",
    maxWidth: 400,
    alignSelf: "center",
  },
  editTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: ink,
    marginBottom: 20,
    textAlign: "center",
  },
  editInput: {
    borderWidth: 1,
    borderColor: "#EBD6C8",
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    color: ink,
    backgroundColor: "#FFFBF7",
    marginBottom: 20,
  },
  optionsList: {
    gap: 8,
    marginBottom: 20,
  },
  optionBtn: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#EBD6C8",
    backgroundColor: "#FFFBF7",
  },
  optionBtnActive: {
    borderColor: ink,
    backgroundColor: "#FBEBD9",
  },
  optionText: {
    fontSize: 15,
    color: "#8B766B",
    textAlign: "center",
  },
  optionTextActive: {
    color: ink,
    fontWeight: "700",
  },
  editActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
    marginTop: 10,
  },
  cancelBtn: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  cancelBtnText: {
    color: "#8B766B",
    fontSize: 15,
    fontWeight: "600",
  },
  saveBtn: {
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
    backgroundColor: ink,
    minWidth: 80,
    alignItems: "center",
  },
  saveBtnText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
});
