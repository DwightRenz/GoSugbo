package com.example.GoSugbo.services;

import com.example.GoSugbo.dto.OrderDtos.*;
import com.example.GoSugbo.entity.*;
import com.example.GoSugbo.exception.ApiException;
import com.example.GoSugbo.repository.*;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;

@Service
@RequiredArgsConstructor
public class OrderService {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final DateTimeFormatter CODE_DATE = DateTimeFormatter.ofPattern("yyyyMMdd");
    private static final int CODE_SUFFIX_LEN = 4;
    private static final int CODE_MAX_ATTEMPTS = 5;

    private static final Map<OrderStatus, Set<OrderStatus>> TRANSITIONS = Map.of(
            OrderStatus.PENDING,          Set.of(OrderStatus.CONFIRMED, OrderStatus.CANCELLED),
            OrderStatus.CONFIRMED,        Set.of(OrderStatus.PREPARING, OrderStatus.CANCELLED),
            OrderStatus.PREPARING,        Set.of(OrderStatus.READY_FOR_PICKUP, OrderStatus.CANCELLED),
            OrderStatus.READY_FOR_PICKUP, Set.of(OrderStatus.PICKED_UP, OrderStatus.CANCELLED),
            OrderStatus.PICKED_UP,        Set.of(OrderStatus.IN_TRANSIT),
            OrderStatus.IN_TRANSIT,       Set.of(OrderStatus.DELIVERED),
            OrderStatus.DELIVERED,        Set.of(OrderStatus.REFUNDED),
            OrderStatus.CANCELLED,        Set.of(),
            OrderStatus.REFUNDED,         Set.of()
    );

    private final OrderRepository orders;
    private final OrderItemRepository orderItems;
    private final PaymentRepository payments;
    private final ProductRepository products;
    private final AddressRepository addresses;
    private final StoreService storeService;
    private final PayMongoService payMongoService;
    private final TrackingBroadcaster trackingBroadcaster;

    // ------------------------------------------------------------------ create

    @Transactional
    public OrderResponse create(int customerId, CreateOrderRequest req) {
        addresses.findByAddressIdAndUserId(req.addressId(), customerId)
                .orElseThrow(() -> ApiException.badRequest("Delivery address does not belong to you"));

        List<OrderItemRequest> lines = req.items();
        Map<Integer, Product> productById = new LinkedHashMap<>();
        Integer storeId = null;

        for (OrderItemRequest line : lines) {
            Product p = products.findById(line.productId())
                    .orElseThrow(() -> ApiException.badRequest(
                            "Product not found: " + line.productId()));
            if (!p.isActive()) {
                throw ApiException.badRequest("Product is inactive: " + p.getName());
            }
            if (storeId == null) {
                storeId = p.getStoreId();
            } else if (!storeId.equals(p.getStoreId())) {
                throw ApiException.badRequest("All items must come from the same store");
            }
            productById.putIfAbsent(p.getProductId(), p);
        }

        Store store = storeService.require(storeId);
        if (store.getStatus() != StoreStatus.ACTIVE) {
            throw ApiException.badRequest("Store is not accepting orders right now");
        }

        BigDecimal subtotal = BigDecimal.ZERO;
        List<OrderItem> itemEntities = new ArrayList<>(lines.size());

        for (OrderItemRequest line : lines) {
            Product p = productById.get(line.productId());
            int qty = line.quantity();

            int updated = products.decrementStock(p.getProductId(), qty);
            if (updated == 0) {
                throw ApiException.conflict("Insufficient stock for product: " + p.getName());
            }

            BigDecimal unitPrice = p.getPrice();
            BigDecimal lineTotal = unitPrice.multiply(BigDecimal.valueOf(qty));
            subtotal = subtotal.add(lineTotal);

            OrderItem item = new OrderItem();
            item.setProductId(p.getProductId());
            item.setProductName(p.getName());
            item.setQuantity(qty);
            item.setUnitPrice(unitPrice);
            item.setLineTotal(lineTotal);
            itemEntities.add(item);
        }

        BigDecimal deliveryFee = nonNegative(req.deliveryFee());
        BigDecimal discount    = nonNegative(req.discount());
        BigDecimal totalAmount = subtotal.add(deliveryFee).subtract(discount);
        if (totalAmount.signum() < 0) {
            throw ApiException.badRequest("Discount cannot exceed subtotal + delivery fee");
        }

        Order order = new Order();
        order.setOrderCode(generateOrderCode());
        order.setCustomerId(customerId);
        order.setStoreId(storeId);
        order.setAddressId(req.addressId());
        order.setStatus(OrderStatus.PENDING);
        order.setSubtotal(subtotal);
        order.setDeliveryFee(deliveryFee);
        order.setDiscount(discount);
        order.setTotalAmount(totalAmount);
        order.setNotes(blankToNull(req.notes()));
        Order saved = orders.save(order);

        for (OrderItem item : itemEntities) {
            item.setOrderId(saved.getOrderId());
        }
        orderItems.saveAll(itemEntities);

        PaymentMethod method = req.paymentMethod() == null
                ? PaymentMethod.COD
                : PaymentMethod.fromValue(req.paymentMethod());
        Payment payment = new Payment();
        payment.setOrderId(saved.getOrderId());
        payment.setMethod(method);
        payment.setAmount(totalAmount);
        payment.setStatus(PaymentStatus.PENDING);
        Payment savedPayment = payments.save(payment);

        return OrderResponse.from(saved, itemEntities, savedPayment);
    }

    // ------------------------------------------------------------------- reads

    @Transactional(readOnly = true)
    public Page<OrderSummaryResponse> listMine(int customerId, Pageable pageable) {
        return orders.findByCustomerIdOrderByPlacedAtDesc(customerId, pageable)
                .map(o -> OrderSummaryResponse.from(o, payments.findByOrderId(o.getOrderId()).orElse(null)));
    }

    @Transactional(readOnly = true)
    public OrderResponse getDetail(int callerId, boolean callerIsAdmin, int orderId) {
        Order order = require(orderId);
        if (!callerIsAdmin && !order.getCustomerId().equals(callerId)) {
            throw ApiException.forbidden("You do not have access to this order");
        }
        List<OrderItem> items = orderItems.findByOrderIdOrderByItemIdAsc(orderId);
        Payment payment = payments.findByOrderId(orderId).orElse(null);
        return OrderResponse.from(order, items, payment);
    }

    @Transactional(readOnly = true)
    public Page<OrderSummaryResponse> listForStore(
            int ownerId, int storeId, OrderStatus status, Pageable pageable) {
        storeService.requireOwned(ownerId, storeId);
        Page<Order> page = (status == null)
                ? orders.findByStoreIdOrderByPlacedAtDesc(storeId, pageable)
                : orders.findByStoreIdAndStatusOrderByPlacedAtDesc(storeId, status, pageable);
        return page.map(o -> OrderSummaryResponse.from(o, payments.findByOrderId(o.getOrderId()).orElse(null)));
    }

    // ------------------------------------------------------------- state moves

    @Transactional
    public OrderSummaryResponse updateStatus(int ownerId, int orderId, String newStatusValue) {
        Order order = require(orderId);
        storeService.requireOwned(ownerId, order.getStoreId());

        OrderStatus next = OrderStatus.fromValue(newStatusValue);

        if (next == OrderStatus.PICKED_UP || next == OrderStatus.IN_TRANSIT
                || next == OrderStatus.DELIVERED) {
            throw ApiException.conflict(
                    "These statuses are set by the assigned rider through the delivery endpoints");
        }
        if (next == OrderStatus.CANCELLED && order.getRiderId() != null) {
            throw ApiException.conflict("Cannot cancel an order that already has a rider");
        }

        validateTransition(order.getStatus(), next);

        order.setStatus(next);
        Order saved = orders.save(order);
        return OrderSummaryResponse.from(saved, payments.findByOrderId(orderId).orElse(null));
    }

    // ------------------------------------------------------------------ cancel

    @Transactional
    public OrderSummaryResponse cancel(int callerId, int orderId, CancelOrderRequest req) {
        Order order = require(orderId);

        boolean isCustomer = order.getCustomerId().equals(callerId);
        boolean isStoreOwner = storeService.isOwner(callerId, order.getStoreId());
        if (!isCustomer && !isStoreOwner) {
            throw ApiException.forbidden("You do not have access to this order");
        }

        if (order.getRiderId() != null) {
            throw ApiException.conflict("A rider is already handling this order");
        }

        if (order.getStatus() != OrderStatus.PENDING
                && order.getStatus() != OrderStatus.CONFIRMED) {
            throw ApiException.conflict(
                    "Order cannot be cancelled once it is " + order.getStatus().getValue());
        }

        List<OrderItem> items = orderItems.findByOrderIdOrderByItemIdAsc(orderId);
        for (OrderItem item : items) {
            products.incrementStock(item.getProductId(), item.getQuantity());
        }

        String reason = blankToNull(req.reason());
        if (reason != null) {
            String prefix = "Cancelled: " + reason;
            order.setNotes(order.getNotes() == null ? prefix : order.getNotes() + "\n" + prefix);
        }

        order.setStatus(OrderStatus.CANCELLED);
        Order saved = orders.save(order);
        return OrderSummaryResponse.from(saved, payments.findByOrderId(orderId).orElse(null));
    }

    // ------------------------------------------------- hosted checkout (UPDATED)

    @Transactional
    public CheckoutResponse initiatePayMongoCheckout(int customerId, int orderId,
                                                     String successUrl, String cancelUrl) {
        Order order = require(orderId);
        if (!order.getCustomerId().equals(customerId)) {
            throw ApiException.forbidden("You do not have access to this order");
        }

        Payment payment = payments.findByOrderId(orderId)
                .orElseThrow(() -> ApiException.notFound("Payment record not found"));

        if (payment.getStatus() == PaymentStatus.PAID) {
            throw ApiException.conflict("Order is already paid");
        }
        if (order.getStatus() == OrderStatus.CANCELLED
                || order.getStatus() == OrderStatus.REFUNDED) {
            throw ApiException.conflict("Cannot pay for a " + order.getStatus().getValue() + " order");
        }

        long amountInCentavos = order.getTotalAmount()
                .multiply(BigDecimal.valueOf(100)).longValue();

        PayMongoService.CheckoutResult result = payMongoService.createCheckoutSession(
                order.getOrderCode(), amountInCentavos, successUrl, cancelUrl);

        payment.setReferenceNo(order.getOrderCode());
        payment.setMethod(PaymentMethod.CARD);
        payment.setPaymongoCheckoutId(result.sessionId());
        payments.save(payment);

        return new CheckoutResponse(result.checkoutUrl(), order.getOrderCode());
    }

    /**
     * Verifies the checkout session against PayMongo and marks the payment paid if it succeeded.
     * Called by the frontend poll while the "Pay now" button is visible, and when the customer
     * returns to the order detail screen after paying.
     */
    @Transactional
    public OrderResponse verifyCheckout(int customerId, int orderId) {
        Order order = require(orderId);
        if (!order.getCustomerId().equals(customerId)) {
            throw ApiException.forbidden("You do not have access to this order");
        }

        Payment payment = payments.findByOrderId(orderId).orElse(null);
        if (payment == null
                || payment.getStatus() == PaymentStatus.PAID
                || payment.getPaymongoCheckoutId() == null) {
            return orderServiceBuild(order);
        }

        Map<String, Object> session = payMongoService.getCheckoutSession(payment.getPaymongoCheckoutId());
        if (session == null) return orderServiceBuild(order);

        @SuppressWarnings("unchecked")
        Map<String, Object> attrs = (Map<String, Object>) session.get("attributes");
        if (attrs == null) return orderServiceBuild(order);

        // PayMongo nests status at payment_intent.attributes.status (or payments[0].attributes.status).
        String intentStatus = null;
        Object paymentsRaw = attrs.get("payments");
        if (paymentsRaw instanceof List<?> list && !list.isEmpty()
                && list.get(0) instanceof Map<?, ?> first) {
            Object firstAttrs = first.get("attributes");
            if (firstAttrs instanceof Map<?, ?> fa && fa.get("status") instanceof String s) {
                intentStatus = s;
            }
        }
        if (intentStatus == null) {
            Object intentRaw = attrs.get("payment_intent");
            if (intentRaw instanceof Map<?, ?> intentMap
                    && intentMap.get("attributes") instanceof Map<?, ?> ia
                    && ia.get("status") instanceof String s) {
                intentStatus = s;
            }
        }

        if ("succeeded".equalsIgnoreCase(intentStatus) || "paid".equalsIgnoreCase(intentStatus)) {
            payment.setStatus(PaymentStatus.PAID);
            payment.setPaidAt(LocalDateTime.now());
            payments.save(payment);
            trackingBroadcaster.paymentPaid(null, orderId, "paid");
        }

        List<OrderItem> items = orderItems.findByOrderIdOrderByItemIdAsc(orderId);
        return OrderResponse.from(order, items, payments.findByOrderId(orderId).orElse(null));
    }

    private OrderResponse orderServiceBuild(Order order) {
        List<OrderItem> items = orderItems.findByOrderIdOrderByItemIdAsc(order.getOrderId());
        return OrderResponse.from(order, items, payments.findByOrderId(order.getOrderId()).orElse(null));
    }

    // ---------------------------------------------------------------- helpers

    @Transactional(readOnly = true)
    public Order require(int orderId) {
        return orders.findById(orderId)
                .orElseThrow(() -> ApiException.notFound("Order not found"));
    }

    private static void validateTransition(OrderStatus from, OrderStatus to) {
        if (from == to) return;
        Set<OrderStatus> allowed = TRANSITIONS.getOrDefault(from, Set.of());
        if (!allowed.contains(to)) {
            throw ApiException.conflict(
                    "Cannot change order status from " + from.getValue() + " to " + to.getValue());
        }
    }

    private String generateOrderCode() {
        String datePart = LocalDate.now().format(CODE_DATE);
        for (int attempt = 0; attempt < CODE_MAX_ATTEMPTS; attempt++) {
            String suffix = randomSuffix(CODE_SUFFIX_LEN);
            String code = "ORD-" + datePart + "-" + suffix;
            if (!orders.existsByOrderCode(code)) {
                return code;
            }
        }
        throw ApiException.conflict("Could not generate a unique order code, please retry");
    }

    private static String randomSuffix(int len) {
        StringBuilder sb = new StringBuilder(len);
        for (int i = 0; i < len; i++) {
            sb.append(CODE_ALPHABET.charAt(RANDOM.nextInt(CODE_ALPHABET.length())));
        }
        return sb.toString();
    }

    private static BigDecimal nonNegative(BigDecimal v) {
        if (v == null) return BigDecimal.ZERO;
        if (v.signum() < 0) throw ApiException.badRequest("Amount cannot be negative");
        return v.setScale(2, java.math.RoundingMode.HALF_UP);
    }

    private static String blankToNull(String s) {
        return (s == null || s.isBlank()) ? null : s.trim();
    }
}