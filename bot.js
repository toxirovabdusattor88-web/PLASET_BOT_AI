
require("dotenv").config();

const TelegramBot = require("node-telegram-bot-api");
const fs = require("fs");
const path = require("path");

const TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = String(process.env.ADMIN_ID || "");

if (!TOKEN || !ADMIN_ID) {
    console.log("XATO: .env faylini tekshiring!");
    process.exit(1);
}

const bot = new TelegramBot(TOKEN, { polling: true });

const DATA_DIR = path.join(__dirname, "data");
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");

if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

function ensureFile(file) {
    if (!fs.existsSync(file)) {
        fs.writeFileSync(file, "[]", "utf8");
    }
}

ensureFile(PRODUCTS_FILE);
ensureFile(ORDERS_FILE);

function readJSON(file) {
    try {
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        return Array.isArray(data) ? data : [];
    } catch (error) {
        console.error("JSON xatosi:", error.message);
        return [];
    }
}

function writeJSON(file, data) {
    const temp = file + ".tmp";
    fs.writeFileSync(temp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(temp, file);
}

function getProducts() {
    const products = readJSON(PRODUCTS_FILE);
    let changed = false;

    products.forEach((product, index) => {
        if (!product.code) {
            product.code = "PL-" + String(index + 1).padStart(3, "0");
            changed = true;
        }
    });

    if (changed) writeJSON(PRODUCTS_FILE, products);
    return products;
}

function getOrders() {
    return readJSON(ORDERS_FILE);
}

function saveProducts(products) {
    writeJSON(PRODUCTS_FILE, products);
}

function saveOrders(orders) {
    writeJSON(ORDERS_FILE, orders);
}

function isAdmin(id) {
    return String(id) === ADMIN_ID;
}

function generateProductCode() {
    const products = getProducts();
    let max = 0;

    products.forEach(product => {
        const match = String(product.code || "").match(/^PL-(\d+)$/);
        if (match) max = Math.max(max, Number(match[1]));
    });

    return "PL-" + String(max + 1).padStart(3, "0");
}

function generateOrderCode() {
    return "ORD-" + Date.now().toString().slice(-8);
}

function money(value) {
    return Number(value || 0).toLocaleString("uz-UZ") + " so‘m";
}

function escapeHTML(text) {
    return String(text || "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

const states = new Map();
const userData = new Map();

function setState(id, state) {
    states.set(String(id), state);
}

function clearState(id) {
    states.delete(String(id));
    userData.delete(String(id));
}

function mainKeyboard(admin = false) {
    const keyboard = [
        [{ text: "🔎 Mahsulot qidirish" }],
        [{ text: "🛍 Barcha mahsulotlar" }],
        [{ text: "💬 Admin bilan bog‘lanish" }]
    ];

    if (admin) {
        keyboard.push([{ text: "⚙️ Admin panel" }]);
    }

    return {
        keyboard,
        resize_keyboard: true
    };
}

function adminKeyboard() {
    return {
        keyboard: [
            [{ text: "➕ Mahsulot qo‘shish" }],
            [{ text: "➖ Mahsulot o‘chirish" }],
            [{ text: "📋 Mahsulotlar ro‘yxati" }],
            [{ text: "📦 Buyurtmalar" }],
            [{ text: "⬅️ Bosh menyu" }]
        ],
        resize_keyboard: true
    };
}

function sendMainMenu(chatId) {
    return bot.sendMessage(
        chatId,
        "🏠 <b>PLASET AI</b>\n\nKerakli bo‘limni tanlang:",
        {
            parse_mode: "HTML",
            reply_markup: mainKeyboard(isAdmin(chatId))
        }
    );
}

function sendAdminMenu(chatId) {
    return bot.sendMessage(chatId, "⚙️ <b>ADMIN PANEL</b>\n\nBo‘limni tanlang:", {
        parse_mode: "HTML",
        reply_markup: adminKeyboard()
    });
}

// MAHSULOTNI KO‘RSATISH — KONTENT HIMOYASI
async function showProduct(chatId, product) {
    const caption =
        `📦 <b>${escapeHTML(product.name)}</b>\n\n` +
        `🔢 Kodi: <code>${escapeHTML(product.code)}</code>\n` +
        `💰 Narxi: ${money(product.price)}\n` +
        `📝 Tavsifi: ${escapeHTML(product.description || "Tavsif yo‘q")}`;

    const protectedOptions = {
        protect_content: true
    };

    if (product.photoFileId) {
        await bot.sendPhoto(
            chatId,
            product.photoFileId,
            protectedOptions
        );
    } else if (product.type === "photo" && product.fileId) {
        await bot.sendPhoto(
            chatId,
            product.fileId,
            protectedOptions
        );
    }

    if (product.videoFileId) {
        await bot.sendVideo(
            chatId,
            product.videoFileId,
            protectedOptions
        );
    } else if (product.type === "video" && product.fileId) {
        await bot.sendVideo(
            chatId,
            product.fileId,
            protectedOptions
        );
    }

    await bot.sendMessage(chatId, caption, {
        parse_mode: "HTML",
        protect_content: true,
        reply_markup: {
            inline_keyboard: [[
                {
                    text: "🛒 Buyurtma berish",
                    callback_data: "order_" + product.code
                }
            ]]
        }
    });
}

// BARCHA MAHSULOTLAR
async function showAllProducts(chatId) {
    const products = getProducts();

    if (!products.length) {
        return bot.sendMessage(chatId, "Hozircha mahsulotlar mavjud emas.");
    }

    for (const product of products) {
        try {
            await showProduct(chatId, product);
        } catch (error) {
            console.error("Mahsulot yuborish xatosi:", error.message);
        }
    }
}

// BUYURTMA BOSHLASH
function startOrder(chatId, user, product) {
    userData.set(String(chatId), {
        product,
        user
    });

    setState(chatId, "order_quantity");

    bot.sendMessage(
        chatId,
        `🛒 <b>${escapeHTML(product.name)}</b>\n\nNechta buyurtma qilmoqchisiz?`,
        { parse_mode: "HTML" }
    );
}

// START
bot.onText(/\/start/, msg => {
    const chatId = msg.chat.id;
    clearState(chatId);

    bot.sendMessage(
        chatId,
        "Assalomu alaykum! PLASET AI botiga xush kelibsiz! 👋",
        { reply_markup: mainKeyboard(isAdmin(chatId)) }
    );
});

// CALLBACK
bot.on("callback_query", async query => {
    const chatId = query.message.chat.id;
    const data = query.data;

    try {
        await bot.answerCallbackQuery(query.id);

        if (data.startsWith("order_")) {
            const code = data.replace("order_", "");
            const product = getProducts().find(p => p.code === code);

            if (!product) {
                return bot.sendMessage(chatId, "Mahsulot topilmadi.");
            }

            startOrder(chatId, query.from, product);
        }

        if (data === "save_product") {
            if (!isAdmin(chatId)) return;

            const draft = userData.get(String(chatId));

            if (!draft || !draft.newProduct) {
                return bot.sendMessage(chatId, "Mahsulot ma’lumotlari topilmadi.");
            }

            const product = draft.newProduct;
            product.code = generateProductCode();
            product.id = Date.now();

            const products = getProducts();
            products.push(product);
            saveProducts(products);

            clearState(chatId);

            await bot.sendMessage(
                chatId,
                `✅ Mahsulot saqlandi!\n\n📦 ${escapeHTML(product.name)}\n🔢 Kodi: ${product.code}`,
                {
                    parse_mode: "HTML",
                    reply_markup: adminKeyboard()
                }
            );
        }

        if (data === "cancel_product") {
            clearState(chatId);
            bot.sendMessage(chatId, "Mahsulot qo‘shish bekor qilindi.", {
                reply_markup: adminKeyboard()
            });
        }
    } catch (error) {
        console.error("Callback xatosi:", error.message);
    }
});

// BARCHA XABARLAR
bot.on("message", async msg => {
    if (!msg.text && !msg.photo && !msg.video && !msg.document && !msg.contact) return;

    const chatId = msg.chat.id;
    const userId = String(msg.from.id);
    const text = (msg.text || "").trim();
    const state = states.get(userId);

    if (text && text.startsWith("/")) return;

    // ADMIN PANEL
    if (text === "⚙️ Admin panel" && isAdmin(userId)) {
        clearState(userId);
        return sendAdminMenu(chatId);
    }

    if (text === "⬅️ Bosh menyu") {
        clearState(userId);
        return sendMainMenu(chatId);
    }

    // MAHSULOT QIDIRISH
    if (text === "🔎 Mahsulot qidirish") {
        clearState(userId);
        setState(userId, "search_product");
        return bot.sendMessage(chatId, "Mahsulot kodini yuboring. Masalan: PL-001");
    }

    if (state === "search_product" && text) {
        const product = getProducts().find(
            p => String(p.code).toUpperCase() === text.toUpperCase()
        );

        clearState(userId);

        if (!product) {
            return bot.sendMessage(chatId, "❌ Bunday kodli mahsulot topilmadi.");
        }

        return showProduct(chatId, product);
    }

    // BARCHA MAHSULOTLAR
    if (text === "🛍 Barcha mahsulotlar") {
        clearState(userId);
        return showAllProducts(chatId);
    }

    // ADMIN BILAN BOG‘LANISH
    if (text === "💬 Admin bilan bog‘lanish") {
        return bot.sendMessage(
            chatId,
            process.env.ADMIN_USERNAME
                ? "Admin bilan bog‘lanish: " + process.env.ADMIN_USERNAME
                : "Admin bilan bog‘lanish uchun administratorga murojaat qiling."
        );
    }

    // MAHSULOT QO‘SHISH
    if (text === "➕ Mahsulot qo‘shish" && isAdmin(userId)) {
        clearState(userId);

        userData.set(userId, {
            newProduct: {
                name: "",
                price: 0,
                description: "",
                photoFileId: null,
                videoFileId: null
            }
        });

        setState(userId, "add_name");
        return bot.sendMessage(chatId, "📦 Mahsulot nomini yuboring:");
    }

    if (state === "add_name" && isAdmin(userId) && text) {
        userData.get(userId).newProduct.name = text;
        setState(userId, "add_price");
        return bot.sendMessage(chatId, "💰 Mahsulot narxini yuboring (faqat raqam):");
    }

    if (state === "add_price" && isAdmin(userId) && text) {
        const price = Number(text.replace(/[^\d.]/g, ""));

        if (!Number.isFinite(price) || price <= 0) {
            return bot.sendMessage(chatId, "❌ Narxni to‘g‘ri kiriting. Masalan: 150000");
        }

        userData.get(userId).newProduct.price = price;
        setState(userId, "add_description");
        return bot.sendMessage(chatId, "📝 Mahsulot tavsifini yuboring:");
    }

    if (state === "add_description" && isAdmin(userId) && text) {
        userData.get(userId).newProduct.description = text;
        setState(userId, "add_media");

        return bot.sendMessage(
            chatId,
            "🖼 Mahsulot rasmini va/yoki videosini yuboring.\n\n" +
            "Ikkalasini ham yuborishingiz mumkin. Tugatgach, Saqlashni bosing.",
            {
                reply_markup: {
                    inline_keyboard: [
                        [{ text: "💾 Saqlash", callback_data: "save_product" }],
                        [{ text: "❌ Bekor qilish", callback_data: "cancel_product" }]
                    ]
                }
            }
        );
    }

    if (state === "add_media" && isAdmin(userId)) {
        const draft = userData.get(userId);

        if (!draft || !draft.newProduct) return;

        if (msg.photo) {
            draft.newProduct.photoFileId = msg.photo[msg.photo.length - 1].file_id;
            return bot.sendMessage(chatId, "✅ Rasm qabul qilindi. Video yuborishingiz yoki saqlashingiz mumkin.");
        }

        if (msg.video) {
            draft.newProduct.videoFileId = msg.video.file_id;
            return bot.sendMessage(chatId, "✅ Video qabul qilindi. Rasm yuborishingiz yoki saqlashingiz mumkin.");
        }

        if (msg.document) {
            const mime = msg.document.mime_type || "";

            if (mime.startsWith("image/")) {
                draft.newProduct.photoFileId = msg.document.file_id;
                return bot.sendMessage(chatId, "✅ Rasm qabul qilindi.");
            }

            if (mime.startsWith("video/")) {
                draft.newProduct.videoFileId = msg.document.file_id;
                return bot.sendMessage(chatId, "✅ Video qabul qilindi.");
            }
        }

        return bot.sendMessage(chatId, "Rasm yoki video yuboring.");
    }

    // MAHSULOT O‘CHIRISH
    if (text === "➖ Mahsulot o‘chirish" && isAdmin(userId)) {
        clearState(userId);
        setState(userId, "delete_product");
        return bot.sendMessage(chatId, "O‘chirmoqchi bo‘lgan mahsulot kodini yuboring. Masalan: PL-001");
    }

    if (state === "delete_product" && isAdmin(userId) && text) {
        const products = getProducts();

        const index = products.findIndex(p =>
            String(p.code).toUpperCase() === text.toUpperCase() ||
            String(p.id) === text
        );

        if (index === -1) {
            return bot.sendMessage(chatId, "❌ Mahsulot topilmadi.");
        }

        const removed = products.splice(index, 1)[0];
        saveProducts(products);
        clearState(userId);

        return bot.sendMessage(
            chatId,
            `✅ ${escapeHTML(removed.name)} mahsuloti o‘chirildi.`,
            {
                parse_mode: "HTML",
                reply_markup: adminKeyboard()
            }
        );
    }

    // MAHSULOTLAR RO‘YXATI
    if (text === "📋 Mahsulotlar ro‘yxati" && isAdmin(userId)) {
        const products = getProducts();

        if (!products.length) {
            return bot.sendMessage(chatId, "Mahsulotlar mavjud emas.");
        }

        let result = "📋 <b>MAHSULOTLAR</b>\n\n";

        products.forEach(p => {
            result +=
                `📦 ${escapeHTML(p.name)}\n` +
                `🔢 ${escapeHTML(p.code)}\n` +
                `💰 ${money(p.price)}\n\n`;
        });

        return bot.sendMessage(chatId, result, { parse_mode: "HTML" });
    }

    // BUYURTMALAR
    if (text === "📦 Buyurtmalar" && isAdmin(userId)) {
        const orders = getOrders();

        if (!orders.length) {
            return bot.sendMessage(chatId, "Hozircha buyurtmalar mavjud emas.");
        }

        await bot.sendMessage(chatId, `📦 Jami buyurtmalar: ${orders.length}`);

        for (const order of orders.slice().reverse()) {
            const details =
                `🧾 <b>${escapeHTML(order.orderCode)}</b>\n\n` +
                `👤 Mijoz: ${escapeHTML(order.customerName)}\n` +
                `🆔 Telegram ID: <code>${escapeHTML(order.telegramId)}</code>\n` +
                `📞 Telefon: ${escapeHTML(order.phone)}\n` +
                `📍 Manzil: ${escapeHTML(order.address)}\n\n` +
                `📦 Mahsulot: ${escapeHTML(order.productName)}\n` +
                `🔢 Mahsulot kodi: ${escapeHTML(order.productCode)}\n` +
                `🔢 Soni: ${order.quantity}\n` +
                `💰 Bir dona narxi: ${money(order.price)}\n` +
                `💵 Jami: ${money(order.total)}\n\n` +
                `📅 Sana: ${escapeHTML(order.date)}`;

            await bot.sendMessage(chatId, details, { parse_mode: "HTML" });
        }

        return;
    }

    // BUYURTMA: MIQDOR
    if (state === "order_quantity" && text) {
        const quantity = Number(text);

        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
            return bot.sendMessage(chatId, "❌ Miqdorni to‘g‘ri kiriting. Masalan: 2");
        }

        const data = userData.get(userId);
        if (!data) return clearState(userId);

        data.quantity = quantity;
        setState(userId, "order_phone");

        return bot.sendMessage(
            chatId,
            "📞 Telefon raqamingizni yuboring yoki pastdagi tugmani bosing:",
            {
                reply_markup: {
                    keyboard: [[
                        { text: "📱 Raqamni yuborish", request_contact: true }
                    ], [
                        { text: "❌ Bekor qilish" }
                    ]],
                    resize_keyboard: true,
                    one_time_keyboard: true
                }
            }
        );
    }

    // BUYURTMA: TELEFON
    if (state === "order_phone") {
        if (text === "❌ Bekor qilish") {
            clearState(userId);
            return sendMainMenu(chatId);
        }

        let phone = "";

        if (msg.contact) {
            phone = msg.contact.phone_number;
        } else if (text) {
            phone = text;
        }

        if (!phone || phone.length < 7) {
            return bot.sendMessage(chatId, "❌ Telefon raqamini to‘g‘ri yuboring.");
        }

        const data = userData.get(userId);
        if (!data) return clearState(userId);

        data.phone = phone;
        setState(userId, "order_address");

        return bot.sendMessage(chatId, "📍 Uy manzilingizni to‘liq yozing:", {
            reply_markup: { remove_keyboard: true }
        });
    }

    // BUYURTMA: MANZIL
    if (state === "order_address" && text) {
        const data = userData.get(userId);
        if (!data) return clearState(userId);

        if (text.length < 5) {
            return bot.sendMessage(chatId, "Manzilni to‘liqroq yozing.");
        }

        const product = data.product;
        const quantity = data.quantity;
        const total = Number(product.price) * quantity;

        const order = {
            orderCode: generateOrderCode(),
            customerName: [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" "),
            telegramId: String(msg.from.id),
            username: msg.from.username || "",
            phone: data.phone,
            address: text,
            productName: product.name,
            productCode: product.code,
            quantity,
            price: Number(product.price),
            total,
            date: new Date().toLocaleString("uz-UZ", {
                timeZone: "Asia/Tashkent"
            })
        };

        const orders = getOrders();
        orders.push(order);
        saveOrders(orders);

        clearState(userId);

        await bot.sendMessage(
            chatId,
            "✅ <b>BIZ SIZNING BUYURTMANGIZNI QABUL QILDIK!</b>\n\n" +
            `🧾 Buyurtma: ${escapeHTML(order.orderCode)}\n` +
            `📦 Mahsulot: ${escapeHTML(order.productName)}\n` +
            `🔢 Soni: ${quantity}\n` +
            `💰 Jami: ${money(total)}\n\n` +
            "Tez orada siz bilan bog‘lanamiz. Rahmat!",
            {
                parse_mode: "HTML",
                reply_markup: mainKeyboard(isAdmin(chatId))
            }
        );

        const adminMessage =
            `🆕 <b>YANGI BUYURTMA!</b>\n\n` +
            `🧾 Buyurtma: ${escapeHTML(order.orderCode)}\n` +
            `👤 Mijoz: ${escapeHTML(order.customerName)}\n` +
            `🆔 Telegram ID: <code>${escapeHTML(order.telegramId)}</code>\n` +
            `📞 Telefon: ${escapeHTML(order.phone)}\n` +
            `📍 Manzil: ${escapeHTML(order.address)}\n\n` +
            `📦 Mahsulot: ${escapeHTML(order.productName)}\n` +
            `🔢 Kod: ${escapeHTML(order.productCode)}\n` +
            `🔢 Soni: ${quantity}\n` +
            `💰 Bir dona: ${money(order.price)}\n` +
            `💵 Jami: ${money(total)}\n` +
            `📅 Sana: ${escapeHTML(order.date)}`;

        try {
            await bot.sendMessage(ADMIN_ID, adminMessage, {
                parse_mode: "HTML"
            });
        } catch (error) {
            console.error("Adminga xabar yuborilmadi:", error.message);
        }

        return;
    }
});

// XATOLAR
bot.on("polling_error", error => {
    console.error("Telegram polling xatosi:", error.message);
});

bot.on("error", error => {
    console.error("Bot xatosi:", error.message);
});

console.log("✅ PLASET AI bot ishga tushdi!");
