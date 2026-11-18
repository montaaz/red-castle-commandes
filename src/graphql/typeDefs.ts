export const typeDefs = /* GraphQL */ `
  scalar DateTime

  type User {
    id: Int!
    fullName: String!
    username: String!
    role: String!
    pointId: Int
    pointName: String
    pointKind: String
    departmentId: Int
    departmentName: String
    managerId: Int
    hasFace: Boolean!
    mustChangePassword: Boolean
    active: Boolean
    lastLoginAt: DateTime
    "Numéro WhatsApp (chiffres, indicatif compris)."
    phone: String
    "Heure limite personnelle HH:MM ; vide = celle du point de vente."
    orderDeadline: String
    "Rappels WhatsApp du jour, ex. « MESSAGE:SENT,VOICE:PENDING »."
    remindersToday: String
  }

  type WhatsAppStatus {
    "Le service de rappels a donné signe de vie dans les deux dernières minutes."
    online: Boolean!
    "État du compte WhatsApp : ready, qr_ready, disconnected…"
    session: String
    checkedAt: DateTime
  }

  type Department {
    id: Int!
    pointId: Int!
    pointName: String!
    name: String!
    icon: String!
    active: Boolean!
  }

  type Point {
    id: Int!
    name: String!
    kind: String!
    address: String
    orderDeadline: String!
    active: Boolean!
    departments: [Department!]!
  }

  type Article {
    id: Int!
    kind: String!
    category: String!
    name: String!
    unit: String!
    sizes: [String!]!
    icon: String!
    active: Boolean!
    departmentIds: [Int!]!
    "Département de la Cuisine Centrale qui prépare cet article."
    kitchenDepartmentId: Int
  }

  "Article tel que le voit un département au moment de commander."
  type CatalogItem {
    id: Int!
    kind: String!
    category: String!
    name: String!
    unit: String!
    sizes: [String!]!
    icon: String!
    maxQty: Float
    "Quantité moyenne commandée par ce département sur 30 jours."
    usualQty: Float
  }

  type OrderItem {
    id: Int!
    articleId: Int!
    name: String!
    icon: String!
    unit: String!
    category: String!
    size: String
    qtyRequested: Float!
    qtyValidated: Float
    qtyReceived: Float
    kitchenDepartmentId: Int
    kitchenDepartmentName: String
    kitchenDepartmentIcon: String
  }

  type Order {
    id: Int!
    code: String!
    kind: String!
    status: String!
    note: String
    isLate: Boolean!
    rejectReason: String
    pointId: Int!
    pointName: String!
    departmentId: Int!
    departmentName: String!
    departmentIcon: String!
    createdById: Int!
    createdByName: String!
    validatedByName: String
    acceptedByName: String
    shippedByName: String
    receivedByName: String
    createdAt: DateTime!
    validatedAt: DateTime
    acceptedAt: DateTime
    shippedAt: DateTime
    receivedAt: DateTime
    items: [OrderItem!]!
    events: [Event!]!
  }

  type Event {
    id: Int!
    orderId: Int
    orderCode: String
    orderStatus: String
    pointId: Int
    pointName: String
    departmentId: Int
    actorId: Int
    actorName: String
    action: String!
    message: String!
    createdAt: DateTime!
  }

  type DeptStatus {
    departmentId: Int!
    departmentName: String!
    icon: String!
    pointId: Int!
    pointName: String!
    deadline: String!
    ordersCount: Int!
    lastOrderAt: DateTime
    minutesLeft: Int!
    "Nombre de journées (parmi celles demandées) où le département a commandé."
    daysOrdered: Int!
    daysTotal: Int!
    "DONE | PENDING | SOON (≤ 30 min) | LATE (heure limite dépassée)"
    state: String!
  }

  type StatusCount {
    status: String!
    count: Int!
  }

  type Kpis {
    ordersToday: Int!
    pendingValidation: Int!
    toAccept: Int!
    inPreparation: Int!
    inDelivery: Int!
    receivedToday: Int!
    lateToday: Int!
    discrepancies30d: Int!
  }

  type StageTimes {
    validation: Float
    acceptance: Float
    preparation: Float
    delivery: Float
    total: Float
  }

  type PointPipeline {
    pointId: Int!
    pointName: String!
    ordersToday: Int!
    enAttente: Int!
    validee: Int!
    acceptee: Int!
    enLivraison: Int!
    recueToday: Int!
  }

  type DayCount {
    day: String!
    count: Int!
    late: Int!
  }

  type TopArticle {
    name: String!
    icon: String!
    unit: String!
    lines: Int!
    qty: Float!
  }

  type Dashboard {
    kpis: Kpis!
    stageTimes: StageTimes!
    byPoint: [PointPipeline!]!
    perDay: [DayCount!]!
    topArticles: [TopArticle!]!
  }

  "Constat tiré des données, avec les commandes concernées quand il y en a."
  type Insight {
    key: String!
    "critical | warning | info | good"
    level: String!
    title: String!
    detail: String!
    "Filtre de commandes (JSON) à ouvrir pour voir le détail."
    filterJson: String
  }

  type PointQty {
    pointName: String!
    qty: Float!
  }

  type ProductionLine {
    key: String!
    kind: String!
    category: String!
    name: String!
    icon: String!
    unit: String!
    size: String
    total: Float!
    orders: Int!
    byPoint: [PointQty!]!
    kitchenDepartmentId: Int
    kitchenDepartmentName: String
    kitchenDepartmentIcon: String
  }

  "Une catégorie du catalogue et le département de cuisine qui la prépare (null si ses articles sont partagés ou non répartis)."
  type KitchenCategory {
    kind: String!
    category: String!
    articles: Int!
    kitchenDepartmentId: Int
    mixed: Boolean!
  }

  input OrderFilter {
    statuses: [String!]
    "Commandes ayant au moins une ligne pour ce département de la Cuisine Centrale."
    kitchenDepartmentId: Int
    pointId: Int
    departmentId: Int
    kind: String
    search: String
    days: Int
    limit: Int
    "Commandes passées aujourd'hui (jour calendaire du restaurant)."
    today: Boolean
    "Commandes réceptionnées aujourd'hui."
    receivedToday: Boolean
    "Uniquement les commandes passées hors délai."
    late: Boolean
    "Uniquement les commandes dont une ligne reçue diffère de la quantité validée."
    withGaps: Boolean
    "Passées depuis plus de N minutes (commandes qui attendent)."
    olderThanMinutes: Int
    "Commandes passées à l'une de ces dates (AAAA-MM-JJ)."
    dates: [String!]
    "Commandes réceptionnées à l'une de ces dates."
    receivedDates: [String!]
  }

  input OrderItemInput {
    articleId: Int!
    size: String
    qty: Float!
  }

  input CreateOrderInput {
    kind: String!
    departmentId: Int
    note: String
    items: [OrderItemInput!]!
    "Articles de la liste explicitement mis à 0 (« pas besoin »). Un employé doit renseigner toute sa liste de produits."
    declinedArticleIds: [Int!]
  }

  input ItemQtyInput {
    itemId: Int!
    qty: Float!
  }

  input UserInput {
    id: Int
    fullName: String!
    username: String!
    password: String
    role: String!
    pointId: Int
    departmentId: Int
    active: Boolean
    phone: String
    "Direction seulement."
    orderDeadline: String
  }

  input ArticleInput {
    id: Int
    kind: String!
    category: String!
    name: String!
    unit: String!
    sizes: [String!]!
    icon: String!
    active: Boolean
    kitchenDepartmentId: Int
  }

  input PointInput {
    id: Int!
    name: String!
    address: String
    orderDeadline: String!
  }

  input DepartmentInput {
    id: Int
    pointId: Int!
    name: String!
    icon: String!
    active: Boolean
  }

  "Lien stock → catalogue : avec 1 unité de stock on obtient perUnit unités de l'article."
  type StockLink {
    articleId: Int!
    articleName: String!
    icon: String!
    unit: String!
    perUnit: Float!
  }
  type StockItem {
    id: Int!
    name: String!
    unit: String!
    links: [StockLink!]!
    quantity: Float!
    minQty: Float!
    avgCost: Float!
    lastPrice: Float
    value: Float!
    low: Boolean!
    active: Boolean!
  }
  type Recipe {
    id: Int!
    inputItemId: Int!
    inputName: String!
    inputUnit: String!
    inputQty: Float!
    inputCost: Float!
    outputItemId: Int!
    outputName: String!
    outputUnit: String!
    ratio: Float!
  }
  type InvoiceLine {
    id: Int!
    stockItemId: Int!
    name: String!
    unit: String!
    qty: Float!
    unitPrice: Float!
  }
  type Invoice {
    id: Int!
    number: String!
    supplier: String!
    date: String!
    note: String
    total: Float!
    createdByName: String
    lines: [InvoiceLine!]!
  }
  type StockMovement {
    id: Int!
    name: String!
    unit: String!
    kind: String!
    qty: Float!
    balanceAfter: Float!
    unitCost: Float
    date: String!
    note: String
    actorName: String
  }
  input StockItemInput {
    id: Int
    name: String!
    unit: String!
    minQty: Float
    "Articles du catalogue fabriqués avec cet article de stock (remplace la liste existante si fourni)."
    links: [StockLinkInput!]
    active: Boolean
  }
  input InventoryLineInput {
    itemId: Int!
    quantity: Float!
  }
  input StockLinkInput {
    articleId: Int!
    perUnit: Float!
  }
  input InvoiceLineInput {
    "Article de stock existant — ou, à défaut, newName/newUnit pour le créer en même temps que la facture."
    stockItemId: Int
    newName: String
    newUnit: String
    qty: Float!
    unitPrice: Float!
  }
  input InvoiceInput {
    number: String!
    supplier: String!
    date: String!
    note: String
    lines: [InvoiceLineInput!]!
  }

  "Réclamation adressée à la direction."
  type Complaint {
    id: Int!
    code: String!
    status: String!
    category: String!
    priority: String!
    subject: String!
    message: String!
    response: String
    authorId: Int!
    authorName: String!
    authorRole: String!
    pointName: String
    departmentName: String
    departmentIcon: String
    orderId: Int
    orderCode: String
    answeredByName: String
    answeredAt: DateTime
    createdAt: DateTime!
    "Réponse reçue mais pas encore lue par l'auteur."
    unseen: Boolean!
  }

  type ComplaintCounts {
    "Direction : toutes celles à traiter. Autres profils : les siennes encore sans réponse."
    pending: Int!
    "Réponses que l'auteur n'a pas encore lues."
    unseen: Int!
  }

  input ComplaintInput {
    category: String!
    priority: String
    subject: String!
    message: String!
    orderId: Int
  }

  type Query {
    me: User
    "La direction voit toutes les réclamations ; chacun ne voit que les siennes."
    complaints(limit: Int): [Complaint!]!
    complaintCounts: ComplaintCounts!
    whatsappStatus: WhatsAppStatus!
    kitchenCategories: [KitchenCategory!]!
    points: [Point!]!
    users: [User!]!
    articles: [Article!]!
    catalog(kind: String!, departmentId: Int): [CatalogItem!]!
    orders(filter: OrderFilter): [Order!]!
    order(id: Int!): Order
    orderCounts: [StatusCount!]!
    "Sans dates : la journée en cours. Avec dates : le bilan de ces journées."
    todayStatus(dates: [String!]): [DeptStatus!]!
    dashboard(dates: [String!]): Dashboard!
    production: [ProductionLine!]!
    insights: [Insight!]!
    "Stock de la Cuisine Centrale (cuisine et direction)."
    stockItems: [StockItem!]!
    recipes: [Recipe!]!
    invoices(from: String, to: String, limit: Int): [Invoice!]!
    stockMovements(itemId: Int, limit: Int): [StockMovement!]!
    events(limit: Int, pointId: Int, dates: [String!]): [Event!]!
  }

  type Mutation {
    createComplaint(input: ComplaintInput!): Complaint!
    "Direction : accepte ou refuse, avec une réponse (obligatoire pour un refus)."
    answerComplaint(id: Int!, accept: Boolean!, response: String): Complaint!
    "L'auteur retire sa réclamation tant qu'elle n'a pas de réponse."
    cancelComplaint(id: Int!): Boolean!
    "Marque comme lues les réponses reçues."
    seeComplaints: Int!
    "Direction : confie tous les articles d'une catégorie à un département de la Cuisine Centrale (null = non réparti)."
    setCategoryKitchen(kind: String!, category: String!, departmentId: Int): Int!
    "Direction : met un message d'essai WhatsApp en file pour cette personne."
    testWhatsApp(userId: Int!, voice: Boolean): Boolean!
    createOrder(input: CreateOrderInput!): Order!
    validateOrder(id: Int!, items: [ItemQtyInput!]!): Order!
    rejectOrder(id: Int!, reason: String!): Order!
    acceptOrder(id: Int!): Order!
    shipOrder(id: Int!): Order!
    receiveOrder(id: Int!, items: [ItemQtyInput!]!): Order!
    "Corrige les quantités (0 = retirer la ligne) et la note. Manager : avant acceptation par la cuisine. Admin : avant expédition."
    updateOrder(id: Int!, items: [ItemQtyInput!]!, note: String): Order!
    "Supprime définitivement une commande ; son contenu reste écrit dans le journal."
    deleteOrder(id: Int!): Boolean!

    saveStockItem(input: StockItemInput!): StockItem!
    "Facture d'achat : fait entrer les quantités en stock et met à jour le coût moyen."
    saveInvoice(input: InvoiceInput!): Invoice!
    "Annule une facture : les quantités ressortent du stock."
    deleteInvoice(id: Int!): Boolean!
    saveRecipe(inputItemId: Int!, outputItemId: Int!, ratio: Float!): Recipe!
    deleteRecipe(id: Int!): Boolean!
    "Transformation : consomme l'article d'entrée, produit l'article de sortie (quantité réelle obtenue)."
    transformStock(recipeId: Int!, inputQty: Float!, outputQty: Float!, date: String!, note: String): Boolean!
    "Inventaire : remplace la quantité en stock par la quantité comptée."
    adjustStock(itemId: Int!, quantity: Float!, note: String): StockItem!
    "Inventaire complet : toutes les quantités comptées sont enregistrées ensemble. Renvoie le nombre d'articles corrigés."
    inventoryStock(lines: [InventoryLineInput!]!, note: String): Int!

    saveUser(input: UserInput!): User!
    changePassword(current: String!, next: String!): Boolean!
    "Mot de passe en clair d'un compte que l'on gère (null s'il n'est pas encore connu). Consultation tracée."
    revealPassword(userId: Int!): String
    "Enregistre un visage : le sien, ou celui d'un utilisateur de son périmètre (admin : tous ; manager : ses employés)."
    enrollFace(descriptor: [Float!]!, userId: Int, password: String!): Boolean!
    removeFace(userId: Int!): Boolean!

    saveArticle(input: ArticleInput!): Article!
    setDepartmentArticle(departmentId: Int!, articleId: Int!, enabled: Boolean!, maxQty: Float): Boolean!
    savePoint(input: PointInput!): Point!
    "Heure limite de commande d'un point : la direction, ou le manager pour son propre point."
    setDeadline(pointId: Int!, time: String!): Point!
    saveDepartment(input: DepartmentInput!): Department!
  }

  type Subscription {
    liveEvent: Event!
  }
`;
