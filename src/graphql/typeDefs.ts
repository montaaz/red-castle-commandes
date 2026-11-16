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
  }

  input OrderFilter {
    statuses: [String!]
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

  type Query {
    me: User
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
    events(limit: Int, pointId: Int, dates: [String!]): [Event!]!
  }

  type Mutation {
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

    saveUser(input: UserInput!): User!
    changePassword(current: String!, next: String!): Boolean!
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
