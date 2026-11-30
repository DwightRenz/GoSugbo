import {
  type ComponentRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import MapView, { Marker } from "react-native-maps";
import * as Location from "expo-location";
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError } from "@/lib/api";
import { formatPeso, isPlusCode } from "@/lib/format";
import { createAddress } from "@/services/rideService";
import {
  fetchAddresses,
  fetchProducts,
  fetchStores,
  placeOrder,
  type AddressResponse,
} from "@/services/orderService";
import type { PaymentMethod, Product, Store } from "@/types/order";

type Coordinates = { latitude: number; longitude: number };

/** Cebu City — used until the customer pins an address. */
const DEFAULT_COORDS: Coordinates = { latitude: 10.3157, longitude: 123.8854 };

const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "cod", label: "Cash on delivery" },
  { value: "gcash", label: "GCash" },
  { value: "maya", label: "Maya" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
];

const ONLINE_METHODS: PaymentMethod[] = ["gcash", "maya", "card", "bank_transfer"];

/** Flat delivery fee charged to the customer; this is also the rider's pay. */
const DELIVERY_FEE = 50;

function errorMessage(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.displayMessage : fallback;
}

export default function PlaceOrderScreen() {
  const [stores, setStores] = useState<Store[]>([]);
  const [storesLoading, setStoresLoading] = useState(true);
  const [storesError, setStoresError] = useState("");
  const [storesNonce, setStoresNonce] = useState(0);

  const [selectedStore, setSelectedStore] = useState<Store | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState("");

  const [cart, setCart] = useState<Record<number, number>>({});

  // One address input + a pin for the rider. No list of saved addresses.
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [deliveryCoords, setDeliveryCoords] = useState<Coordinates | null>(null);
  const [deliveryCity, setDeliveryCity] = useState("Cebu City");
  const [deliveryProvince, setDeliveryProvince] = useState("Cebu");
  const [locating, setLocating] = useState(false);
  const [savedAddresses, setSavedAddresses] = useState<AddressResponse[]>([]);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cod");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const formScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const notesRef = useRef<ComponentRef<typeof TextInput>>(null);

  // A previous visit could leave the form scrolled to the payment section.
  // Start every visit at the top with the keyboard dismissed.
  useFocusEffect(
    useCallback(() => {
      notesRef.current?.blur();
      formScrollRef.current?.scrollTo({ y: 0, animated: false });
    }, []),
  );

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) setStoresLoading(true);
    });
    fetchStores()
      .then((page) => {
        if (!active) return;
        setStores(page.content ?? []);
        setStoresError("");
      })
      .catch((e: unknown) => {
        if (!active) return;
        setStoresError(errorMessage(e, "Could not load stores."));
      })
      .finally(() => {
        if (active) setStoresLoading(false);
      });
    return () => {
      active = false;
    };
  }, [storesNonce]);

  // Only used to reuse an address instead of saving a duplicate on every order.
  useEffect(() => {
    let active = true;
    fetchAddresses()
      .then((list) => {
        if (active) setSavedAddresses(list);
      })
      .catch(() => {
        if (active) setSavedAddresses([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedStore) return;

    let active = true;
    void Promise.resolve().then(() => {
      if (active) setProductsLoading(true);
    });
    fetchProducts(selectedStore.id)
      .then((page) => {
        if (!active) return;
        setProducts(page.content ?? []);
        setProductsError("");
      })
      .catch((e: unknown) => {
        if (!active) return;
        setProductsError(errorMessage(e, "Could not load this store's menu."));
      })
      .finally(() => {
        if (active) setProductsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedStore]);

  // Switching stores mounts a fresh form; make sure it opens at the top.
  useEffect(() => {
    if (!selectedStore) return;
    formScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [selectedStore]);

  const cartItems = useMemo(
    () =>
      products
        .filter((p) => (cart[p.id] ?? 0) > 0)
        .map((p) => ({ product: p, quantity: cart[p.id] })),
    [cart, products],
  );
  const subtotal = cartItems.reduce(
    (sum, line) => sum + line.product.price * line.quantity,
    0,
  );
  const itemCount = cartItems.reduce((sum, line) => sum + line.quantity, 0);

  function changeQuantity(product: Product, delta: number) {
    setFormError("");
    setCart((current) => {
      const next = { ...current };
      const value = Math.min(
        Math.max((next[product.id] ?? 0) + delta, 0),
        Math.min(product.stock, 99),
      );
      if (value === 0) delete next[product.id];
      else next[product.id] = value;
      return next;
    });
  }

  function goBack() {
    if (selectedStore) {
      setSelectedStore(null);
      setCart({});
      setProducts([]);
      setProductsError("");
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace("/home");
  }

  /** Attach coordinates + city/province to the pinned address. */
  async function applyCoordinates(coords: Coordinates, typedAddress?: string) {
    setDeliveryCoords(coords);
    try {
      const reverse = await Location.reverseGeocodeAsync(coords);
      const geo = reverse[0];
      if (geo) {
        if (typedAddress) {
          setDeliveryAddress(typedAddress);
        } else {
          const parts = [geo.streetNumber, geo.street, geo.district, geo.city]
            .filter((p): p is string => !!p && !isPlusCode(p));
          if (parts.length) setDeliveryAddress(parts.join(" "));
        }
        setDeliveryCity(geo.city ?? geo.subregion ?? "Cebu City");
        setDeliveryProvince(geo.region ?? "Cebu");
      } else if (typedAddress) {
        setDeliveryAddress(typedAddress);
      }
    } catch {
      if (typedAddress) setDeliveryAddress(typedAddress);
    }
  }

  async function locateAddress() {
    const query = deliveryAddress.trim();
    if (!query || locating) return;
    Keyboard.dismiss();
    setLocating(true);
    setFormError("");
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        setFormError("Allow location access to find your delivery address.");
        return;
      }
      const found = await Location.geocodeAsync(query);
      if (!found.length) {
        setFormError("No location found. Try adding the city or province.");
        return;
      }
      await applyCoordinates(
        { latitude: found[0].latitude, longitude: found[0].longitude },
        query,
      );
    } catch {
      setFormError("Could not find that address right now. Try again.");
    } finally {
      setLocating(false);
    }
  }

  async function useCurrentLocation() {
    if (locating) return;
    setLocating(true);
    setFormError("");
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        setFormError("Allow location access to use your current location.");
        return;
      }
      const position = await Location.getCurrentPositionAsync({});
      await applyCoordinates({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      });
    } catch {
      setFormError("Could not get your location. Try again.");
    } finally {
      setLocating(false);
    }
  }

  async function submitOrder() {
    const line1 = deliveryAddress.trim();
    if (!line1) {
      setFormError("Enter your delivery address first.");
      return;
    }
    if (!deliveryCoords) {
      setFormError("Tap Find on map so the rider can see where to deliver.");
      return;
    }
    if (cartItems.length === 0) {
      setFormError("Add at least one item to your order.");
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      // Reuse a matching saved address; otherwise save this one for the rider.
      const match = savedAddresses.find(
        (a) => a.line1?.trim().toLowerCase() === line1.toLowerCase(),
      );
      const address =
        match ??
        (await createAddress({
          label: "Delivery address",
          line1,
          city: deliveryCity,
          province: deliveryProvince,
          latitude: deliveryCoords.latitude,
          longitude: deliveryCoords.longitude,
        }));
      if (!match) setSavedAddresses((list) => [...list, address]);

      const order = await placeOrder({
        addressId: address.id,
        items: cartItems.map((line) => ({
          productId: line.product.id,
          quantity: line.quantity,
        })),
        paymentMethod,
        deliveryFee: DELIVERY_FEE,
        notes: notes.trim() || undefined,
      });
      router.replace({
        pathname: "/order-detail",
        params: { orderId: String(order.id) },
      });
    } catch (e) {
      const message = errorMessage(e, "Could not place your order.");
      setFormError(message);
      Alert.alert("Order not placed", message);
    } finally {
      setSubmitting(false);
    }
  }

  /** Keep the multiline note above the keyboard while typing. */
  function revealNotes() {
    // Give the keyboard/layout a frame to settle before scrolling.
    setTimeout(() => formScrollRef.current?.scrollToEnd({ animated: true }), 80);
  }

  /**
   * TextInput fires onContentSizeChange on mount with an empty value. Scrolling
   * then would jump the form to the bottom before the customer taps anything.
   */
  function revealNotesWhileTyping() {
    if (!notes.trim()) return;
    revealNotes();
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <View style={styles.header}>
          <Pressable
            onPress={goBack}
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={styles.headerButton}>
            <Text style={styles.backArrow}>‹</Text>
          </Pressable>
          <Text style={styles.headerTitle}>
            {selectedStore ? selectedStore.name : "Place an order"}
          </Text>
          <View style={styles.headerButton} />
        </View>

        {!selectedStore ? (
          storesLoading && stores.length === 0 ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color="#4C1C24" />
              <Text style={styles.centerText}>Finding stores near you…</Text>
            </View>
          ) : storesError ? (
            <View style={styles.center}>
              <Text style={styles.errorText}>{storesError}</Text>
              <Pressable
                onPress={() => setStoresNonce((n) => n + 1)}
                style={styles.retryButton}>
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          ) : (
            <ScrollView
              contentContainerStyle={styles.content}
              refreshControl={
                <RefreshControl
                  refreshing={storesLoading}
                  onRefresh={() => setStoresNonce((n) => n + 1)}
                  tintColor="#4C1C24"
                />
              }>
              <Text style={styles.sectionTitle}>Choose a store</Text>
              {stores.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>No stores are open right now.</Text>
                </View>
              ) : (
                stores.map((store) => (
                  <Pressable
                    key={store.id}
                    accessibilityRole="button"
                    onPress={() => {
                      setSelectedStore(store);
                      setCart({});
                      setProducts([]);
                      setProductsError("");
                    }}
                    style={({ pressed }) => [
                      styles.card,
                      pressed && styles.pressed,
                    ]}>
                    <View style={styles.storeIcon}>
                      {store.logoImage ?
                        <Image
                          source={{ uri: store.logoImage }}
                          style={styles.storeLogo}
                          resizeMode="cover"
                        />
                      : <Text style={styles.storeEmoji}>🏪</Text>}
                    </View>
                    <View style={styles.cardBody}>
                      <Text style={styles.cardTitle}>{store.name}</Text>
                      <Text style={styles.cardSubtitle} numberOfLines={2}>
                        {store.description || "Local flavors, made fresh."}
                      </Text>
                    </View>
                    <Text style={styles.chevron}>›</Text>
                  </Pressable>
                ))
              )}
            </ScrollView>
          )
        ) : (
          <>
            <ScrollView
              ref={formScrollRef}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled">
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setSelectedStore(null);
                  setCart({});
                  setProducts([]);
                  setProductsError("");
                }}
                style={styles.changeStore}>
                <Text style={styles.changeStoreText}>← Change store</Text>
              </Pressable>

              <Text style={styles.sectionTitle}>Pick your order</Text>
              {productsLoading && products.length === 0 ? (
                <View style={styles.inlineCenter}>
                  <ActivityIndicator color="#4C1C24" />
                  <Text style={styles.centerText}>Loading the menu…</Text>
                </View>
              ) : productsError ? (
                <View style={styles.inlineCenter}>
                  <Text style={styles.errorText}>{productsError}</Text>
                </View>
              ) : products.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>
                    This store has no items available yet.
                  </Text>
                </View>
              ) : (
                products.map((product) => {
                  const quantity = cart[product.id] ?? 0;
                  return (
                    <View key={product.id} style={styles.productCard}>
                      <View style={styles.productImage}>
                        {product.image ?
                          <Image
                            source={{ uri: product.image }}
                            style={styles.productImage}
                            resizeMode="cover"
                          />
                        : <Text style={styles.productEmoji}>🍽️</Text>}
                      </View>
                      <View style={styles.cardBody}>
                        <Text style={styles.cardTitle} numberOfLines={2}>
                          {product.name}
                        </Text>
                        <Text style={styles.cardSubtitle} numberOfLines={2}>
                          {product.description || product.category || "Freshly prepared"}
                        </Text>
                        <View style={styles.productFooter}>
                          <Text style={styles.price}>
                            {formatPeso(product.price)}
                          </Text>
                          <View style={styles.stepper}>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Remove one ${product.name}`}
                              disabled={quantity === 0}
                              onPress={() => changeQuantity(product, -1)}
                              style={[
                                styles.stepperButton,
                                quantity === 0 && styles.stepperDisabled,
                              ]}>
                              <Text style={styles.stepperText}>−</Text>
                            </Pressable>
                            <Text style={styles.quantity}>{quantity}</Text>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Add one ${product.name}`}
                              disabled={quantity >= Math.min(product.stock, 99)}
                              onPress={() => changeQuantity(product, 1)}
                              style={[
                                styles.stepperButton,
                                quantity >= Math.min(product.stock, 99) &&
                                  styles.stepperDisabled,
                              ]}>
                              <Text style={styles.stepperText}>+</Text>
                            </Pressable>
                          </View>
                        </View>
                        {product.stock === 0 && (
                          <Text style={styles.outOfStock}>Out of stock</Text>
                        )}
                      </View>
                    </View>
                  );
                })
              )}

              <Text style={styles.sectionTitle}>Delivery address</Text>
              <View style={styles.addressBox}>
                <TextInput
                  value={deliveryAddress}
                  onChangeText={(text) => {
                    setDeliveryAddress(text);
                    setDeliveryCoords(null);
                    setFormError("");
                  }}
                  placeholder="Street, building, city"
                  placeholderTextColor="#A9968C"
                  style={styles.input}
                  returnKeyType="search"
                  onSubmitEditing={locateAddress}
                />
                <View style={styles.addressActions}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={locateAddress}
                    disabled={locating || !deliveryAddress.trim()}
                    style={({ pressed }) => [
                      styles.locateButton,
                      (locating || !deliveryAddress.trim()) && styles.placeDisabled,
                      pressed && styles.pressed,
                    ]}>
                    {locating ?
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    : <Text style={styles.locateButtonText}>Find on map</Text>}
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={useCurrentLocation}
                    disabled={locating}
                    style={styles.currentLocationButton}>
                    <Text style={styles.currentLocationText}>Use my location</Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.map}>
                <MapView
                  style={StyleSheet.absoluteFill}
                  initialRegion={{
                    ...(deliveryCoords ?? DEFAULT_COORDS),
                    latitudeDelta: 0.01,
                    longitudeDelta: 0.01,
                  }}
                  region={
                    deliveryCoords ?
                      {
                        ...deliveryCoords,
                        latitudeDelta: 0.01,
                        longitudeDelta: 0.01,
                      }
                    : undefined
                  }
                  scrollEnabled={false}
                  zoomEnabled={false}
                  rotateEnabled={false}
                  pitchEnabled={false}>
                  {deliveryCoords && (
                    <Marker
                      coordinate={deliveryCoords}
                      title="Deliver here"
                      description={deliveryAddress}
                      pinColor="#922E34"
                      stopPropagation
                    />
                  )}
                </MapView>
                {!deliveryCoords && (
                  <View
                    style={[StyleSheet.absoluteFill, styles.mapHintOverlay]}
                    pointerEvents="none">
                    <Text style={styles.mapHintText}>
                      Search your address or use your location to drop a pin.
                    </Text>
                  </View>
                )}
              </View>
              <Text style={styles.mapCaption}>
                The pin is saved with your address so the rider knows where to go.
              </Text>

              <Text style={styles.sectionTitle}>Payment method</Text>
              {PAYMENT_METHODS.map((method) => {
                const checked = paymentMethod === method.value;
                const online = ONLINE_METHODS.includes(method.value);
                return (
                  <Pressable
                    key={method.value}
                    accessibilityRole="radio"
                    accessibilityState={{ checked }}
                    onPress={() => setPaymentMethod(method.value)}
                    style={({ pressed }) => [
                      styles.option,
                      checked && styles.optionChecked,
                      pressed && styles.pressed,
                    ]}>
                    <View style={styles.radio}>
                      {checked && <View style={styles.radioDot} />}
                    </View>
                    <View style={styles.cardBody}>
                      <Text style={styles.optionTitle}>{method.label}</Text>
                      {online && (
                        <Text style={styles.cardSubtitle}>
                          You&apos;ll be sent to a secure checkout after ordering
                        </Text>
                      )}
                    </View>
                  </Pressable>
                );
              })}

              <Text style={styles.sectionTitle}>Note to the store</Text>
              <TextInput
                ref={notesRef}
                value={notes}
                onChangeText={setNotes}
                onFocus={revealNotes}
                onContentSizeChange={revealNotesWhileTyping}
                placeholder="Extra sauces, no onions…"
                multiline
                maxLength={500}
                returnKeyType="done"
                onSubmitEditing={() => notesRef.current?.blur()}
                style={styles.notesInput}
              />

              {!!formError && (
                <Text style={styles.errorText} accessibilityLiveRegion="polite">
                  {formError}
                </Text>
              )}

              <View style={styles.footerSpacer} />
            </ScrollView>

            <View style={styles.footer}>
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>
                  {itemCount} {itemCount === 1 ? "item" : "items"} · delivery{" "}
                  {formatPeso(DELIVERY_FEE)}
                </Text>
                <Text style={styles.totalValue}>
                  {formatPeso(subtotal + DELIVERY_FEE)}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={submitOrder}
                disabled={submitting || cartItems.length === 0}
                style={({ pressed }) => [
                  styles.placeButton,
                  (submitting || cartItems.length === 0) && styles.placeDisabled,
                  pressed && styles.pressed,
                ]}>
                {submitting ?
                  <ActivityIndicator color="#FFFFFF" />
                : <Text style={styles.placeButtonText}>Place order</Text>}
              </Pressable>
            </View>
          </>
        )}
      </KeyboardAvoidingView>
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
  content: { paddingHorizontal: 20, paddingBottom: 12, gap: 10 },
  sectionTitle: {
    color: "#4C1C24",
    fontSize: 14,
    fontWeight: "800",
    marginTop: 12,
    marginBottom: 2,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FFFFFF",
    borderRadius: 15,
    borderWidth: 1,
    borderColor: "#E3CFB9",
    padding: 12,
  },
  productCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    backgroundColor: "#FFFFFF",
    borderRadius: 15,
    borderWidth: 1,
    borderColor: "#E3CFB9",
    padding: 12,
  },
  storeIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: "#F4EADD",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  storeLogo: { width: 48, height: 48 },
  storeEmoji: { fontSize: 24 },
  productImage: {
    width: 64,
    height: 64,
    borderRadius: 12,
    backgroundColor: "#F4EADD",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  productEmoji: { fontSize: 28 },
  cardBody: { flex: 1, gap: 3 },
  cardTitle: { color: "#4C1C24", fontSize: 15, fontWeight: "700" },
  cardSubtitle: { color: "#88766E", fontSize: 12 },
  chevron: { color: "#A84A3D", fontSize: 26, lineHeight: 28 },
  pressed: { opacity: 0.8 },
  price: { color: "#26734D", fontSize: 15, fontWeight: "800" },
  productFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 6,
  },
  stepper: { flexDirection: "row", alignItems: "center", gap: 8 },
  stepperButton: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#A84A3D",
    alignItems: "center",
    justifyContent: "center",
  },
  stepperDisabled: { opacity: 0.35 },
  stepperText: { color: "#4C1C24", fontSize: 18, fontWeight: "700" },
  quantity: { color: "#4C1C24", fontSize: 14, fontWeight: "700", minWidth: 18, textAlign: "center" },
  outOfStock: { color: "#A92D36", fontSize: 11, fontWeight: "700" },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#E3CFB9",
    padding: 12,
  },
  optionChecked: { borderColor: "#922E34", borderWidth: 2 },
  optionTitle: { color: "#4C1C24", fontSize: 14, fontWeight: "700" },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: "#922E34",
    alignItems: "center",
    justifyContent: "center",
  },
  radioDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: "#922E34" },
  addressBox: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#E3CFB9",
    padding: 12,
    gap: 10,
  },
  input: {
    minHeight: 42,
    borderWidth: 1,
    borderColor: "#E3CFB9",
    borderRadius: 10,
    paddingHorizontal: 12,
    color: "#4C1C24",
    backgroundColor: "#FFFFFF",
    fontSize: 13,
  },
  addressActions: { flexDirection: "row", gap: 8 },
  locateButton: {
    minHeight: 38,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: "#922E34",
    alignItems: "center",
    justifyContent: "center",
  },
  locateButtonText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  currentLocationButton: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#4C1C24",
    alignItems: "center",
    justifyContent: "center",
  },
  currentLocationText: { color: "#4C1C24", fontSize: 12, fontWeight: "700" },
  map: {
    height: 180,
    borderRadius: 14,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#E3CFB9",
    backgroundColor: "#EDE0D0",
  },
  mapHintOverlay: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    backgroundColor: "#FFFFFFAA",
  },
  mapHintText: { color: "#4C1C24", fontSize: 12, textAlign: "center" },
  mapCaption: { color: "#88766E", fontSize: 11, textAlign: "center" },
  notesInput: {
    minHeight: 70,
    textAlignVertical: "top",
    borderWidth: 1,
    borderColor: "#E3CFB9",
    borderRadius: 12,
    padding: 12,
    color: "#4C1C24",
    backgroundColor: "#FFFFFF",
    fontSize: 13,
  },
  changeStore: { paddingVertical: 6 },
  changeStoreText: { color: "#922E34", fontSize: 13, fontWeight: "700" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingHorizontal: 24,
  },
  inlineCenter: { paddingVertical: 24, alignItems: "center", gap: 8 },
  centerText: { color: "#4C1C24", fontSize: 13 },
  errorText: { color: "#A92D36", fontSize: 13, textAlign: "center" },
  emptyBox: { alignItems: "center", paddingVertical: 24 },
  emptyText: { color: "#88766E", fontSize: 13, textAlign: "center" },
  retryButton: {
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: "#4C1C24",
    alignItems: "center",
    justifyContent: "center",
  },
  retryText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  footerSpacer: { height: 24 },
  footer: {
    borderTopWidth: 1,
    borderTopColor: "#E3CFB9",
    backgroundColor: "#F8F3EB",
    paddingHorizontal: 20,
    paddingVertical: 12,
    gap: 8,
  },
  totalRow: { flexDirection: "row", justifyContent: "space-between" },
  totalLabel: { color: "#88766E", fontSize: 13 },
  totalValue: { color: "#4C1C24", fontSize: 16, fontWeight: "800" },
  placeButton: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: "#922E34",
    alignItems: "center",
    justifyContent: "center",
  },
  placeDisabled: { opacity: 0.5 },
  placeButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" },
});
