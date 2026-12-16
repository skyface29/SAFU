package ru.student.safuhub.ui

import android.animation.ValueAnimator
import android.app.Activity
import android.os.Build
import ru.student.safuhub.feature.backup.BackupManager
import ru.student.safuhub.ui.kit.AlertAction
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import ru.student.safuhub.App
import ru.student.safuhub.background.BackgroundRefresh
import ru.student.safuhub.core.Defaults
import ru.student.safuhub.core.prefBool
import ru.student.safuhub.core.prefString
import ru.student.safuhub.data.AppScope
import ru.student.safuhub.data.ScheduleQuery
import ru.student.safuhub.data.ScheduleStore
import ru.student.safuhub.feature.board.BoardBatchScreen
import ru.student.safuhub.feature.board.BoardBatchesListScreen
import ru.student.safuhub.feature.board.BoardPhoto
import ru.student.safuhub.feature.board.BoardRouter
import ru.student.safuhub.feature.board.LessonPhotos
import ru.student.safuhub.feature.eggs.Oracle
import ru.student.safuhub.feature.fx.CelebrationOverlay
import ru.student.safuhub.feature.fx.Celebrations
import ru.student.safuhub.feature.grades.GradeSync
import ru.student.safuhub.feature.lock.AppLock
import ru.student.safuhub.feature.lock.AppLockLayer
import ru.student.safuhub.feature.mail.MailRouter
import ru.student.safuhub.feature.mail.MailWatch
import ru.student.safuhub.feature.sakai.SakaiSync
import ru.student.safuhub.screens.appearance.AppearanceSheet
import ru.student.safuhub.screens.attendance.AttendanceScreen
import ru.student.safuhub.screens.developer.Developer
import ru.student.safuhub.screens.developer.DeveloperScreen
import ru.student.safuhub.screens.files.FilesTab
import ru.student.safuhub.screens.home.HomeScreen
import ru.student.safuhub.screens.profile.ProfileScreen
import ru.student.safuhub.screens.registration.RegistrationScreen
import ru.student.safuhub.screens.schedule.ScheduleScreen
import ru.student.safuhub.screens.subjects.SubjectsScreen
import ru.student.safuhub.screens.tasks.TasksScreen
import ru.student.safuhub.system.NotifyHooks
import ru.student.safuhub.system.Permissions
import ru.student.safuhub.system.rememberCamera
import ru.student.safuhub.ui.design.AmbientBackground
import ru.student.safuhub.ui.design.Haptics
import ru.student.safuhub.ui.design.gradientTint
import ru.student.safuhub.ui.kit.DoneSheet
import ru.student.safuhub.ui.kit.Dialogs
import ru.student.safuhub.ui.kit.FormScreen
import ru.student.safuhub.ui.kit.FormSection
import ru.student.safuhub.ui.kit.LocalSheets
import ru.student.safuhub.ui.kit.Nav
import ru.student.safuhub.ui.kit.NavigationStack
import ru.student.safuhub.ui.kit.SfIcon
import ru.student.safuhub.ui.kit.SheetBinding
import ru.student.safuhub.ui.kit.SheetHost
import ru.student.safuhub.ui.kit.SheetItem
import ru.student.safuhub.ui.kit.SheetsLayer
import ru.student.safuhub.ui.kit.packChrome
import ru.student.safuhub.ui.theme.Brand
import ru.student.safuhub.ui.theme.Design
import ru.student.safuhub.ui.theme.Ios
import ru.student.safuhub.ui.theme.LocalDark
import ru.student.safuhub.ui.theme.ThemePack
import ru.student.safuhub.ui.theme.Ts
import ru.student.safuhub.ui.theme.ft
import java.time.Instant

/** Ссылки safu:// и нажатия на уведомления, пришедшие в активити */
object DeepLinks {
    val pending = mutableStateOf<String?>(null)
    val notification = mutableStateOf<Map<String, String>?>(null)
    /** «Открыть с помощью» копию .safubackup */
    val backup = mutableStateOf<android.net.Uri?>(null)
    /** «Поделиться» файлами в САФУ */
    val shared = mutableStateOf<List<android.net.Uri>?>(null)
}

/** Переключить вкладку из любого места (как запись в memory.tabID) */
object TabRouter {
    fun select(tab: AppTab) = Defaults.set("memory.tabID", tab.raw)
}

/** Высота нижней панели — экраны добавляют отступ снизу */
val LocalTabBarPadding = staticCompositionLocalOf { 0.dp }

@Composable
fun RootView() {
    val sheets = remember { SheetHost() }
    val ctx = LocalContext.current
    val activity = ctx as? Activity
    var tab by prefString("memory.tabID", "home")
    val tabsRaw by prefString("tabs.order", AppTab.defaultRaw)
    var onboarded by prefBool("onboarded", false)
    var onboardingAgain by prefBool("onboarding.again", false)
    var appearanceOpen by prefBool("ui.appearanceOpen", false)
    val privacyShield by prefBool("privacy.shield", true)
    var showSplash by remember { mutableStateOf(true) }
    var registering by remember { mutableStateOf(false) }
    var active by remember { mutableStateOf(true) }
    var lastActiveRefresh by remember { mutableStateOf(Instant.now()) }
    val showBoards = remember { mutableStateOf(false) }
    val showSync = remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val tabs = AppTab.parse(tabsRaw)
    val navs = remember { HashMap<AppTab, Nav>() }
    val holder = rememberSaveableStateHolder()

    // шторка приватности: на Android 13+ система сама прячет снимок в списке приложений
    LaunchedEffect(privacyShield) {
        if (Build.VERSION.SDK_INT >= 33) activity?.setRecentsScreenshotEnabled(!privacyShield)
    }

    // жизненный цикл: блокировка, обновление при возвращении
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e ->
            when (e) {
                Lifecycle.Event.ON_RESUME -> {
                    active = true
                    NotifyHooks.foreground = true
                    AppLock.authenticate(auto = true)
                    Celebrations.checkOnOpen(ScheduleStore.data)
                    // синхронизация с компьютером: пока приложение открыто, телефон заходит на него сам
                    ru.student.safuhub.feature.pcsync.PCSync.onForeground()
                    if (Instant.now().epochSecond - lastActiveRefresh.epochSecond > 120) {
                        lastActiveRefresh = Instant.now()
                        ScheduleStore.reloadFromDisk()
                        AppScope.launch {
                            ScheduleStore.sync()
                            ScheduleStore.refreshSideEffects()
                            SakaiSync.autoImport()
                        }
                    }
                }
                Lifecycle.Event.ON_PAUSE -> { active = false; NotifyHooks.foreground = false }
                Lifecycle.Event.ON_STOP -> {
                    ru.student.safuhub.feature.pcsync.PCSync.onBackground()
                    BackgroundRefresh.schedule(App.ctx)
                    AppLock.lock()
                    Defaults.flush()
                }
                else -> {}
            }
        }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }

    // первый запуск: регистрация, заставка, блокировка
    LaunchedEffect(Unit) {
        if (!onboarded && !ScheduleStore.isConfigured) registering = true
        // домашка: перенос старых «ДЗ»-задач, вкладка и блок на главной (один раз), сроки — под расписание
        ru.student.safuhub.data.HomeworkStore.load()
        ru.student.safuhub.data.HomeworkStore.migrateFromTasks()
        AppTab.addHomeworkOnce()
        HomeSection.addHomeworkOnce()
        HomeSection.leanOnce()
        ru.student.safuhub.data.HomeworkStore.reconcile(ScheduleStore.data)
        if (tabs.none { it.raw == tab }) tab = tabs.firstOrNull()?.raw ?: "home"
        AppLock.lock()
        NotifyHooks.onForegroundFxEnd = { AppScope.launch { Celebrations.checkOnOpen(ScheduleStore.data) } }
        launch { delay(400); AppLock.authenticate(auto = true) }
        // Keep the existing logo visible briefly without the old 900 ms hold.
        delay(if (ValueAnimator.areAnimatorsEnabled()) 380 else 0)
        showSplash = false
    }

    // сначала даём нарисоваться первому экрану — остальное потом
    LaunchedEffect(Unit) {
        delay(350)
        ru.student.safuhub.widget.Widgets.updateAll(App.ctx)
        ru.student.safuhub.feature.board.LessonPhotosPDF.cleanTemp()
        if (onboarded) Permissions.requestNotifications()
        Celebrations.checkOnOpen(ScheduleStore.data)
        ScheduleStore.sync()
        ScheduleStore.refreshSideEffects()
        Celebrations.scheduleNotifications(ScheduleStore.data)
        SakaiSync.autoImport()
        delay(4000)
        GradeSync.autoRun(ScheduleQuery.subjects(ScheduleStore.data))
    }

    // телефон не связан, а в этом Wi‑Fi нашёлся компьютер с Арктикой — предлагаем один раз
    val syncOffer = ru.student.safuhub.feature.pcsync.PCSync.offer
    LaunchedEffect(syncOffer) {
        val f = syncOffer ?: return@LaunchedEffect
        val sync = ru.student.safuhub.feature.pcsync.PCSync
        Dialogs.alert("Рядом компьютер с Арктикой",
            "«${f.pc}» в этой же сети Wi‑Fi. Свяжи их — и ДЗ, задачи и заметки станут общими сами. На компьютере нужно будет нажать «Разрешить».",
            AlertAction("Связать", AlertAction.Role.BOLD) { sync.offer = null; sync.pairWith(f); showSync.value = true },
            AlertAction("Больше не предлагать") { sync.neverOffer() },
            AlertAction("Не сейчас", AlertAction.Role.CANCEL) { sync.offer = null })
    }

    // «Показать в расписании» из домашки — на вкладку «Пары» (там выберется нужный день)
    val jumpTarget = ru.student.safuhub.data.ScheduleJump.target
    LaunchedEffect(jumpTarget) {
        if (jumpTarget != null) {
            val dest = if (tabs.contains(AppTab.SCHEDULE)) AppTab.SCHEDULE.raw else return@LaunchedEffect
            if (tab != dest) tab = dest
        }
    }

    // салют в конце последней пары
    val finish = Celebrations.nextFinish(ScheduleStore.data)
    LaunchedEffect(finish, active) {
        if (!active || finish == null) return@LaunchedEffect
        val wait = finish.toEpochMilli() - System.currentTimeMillis() + 1000
        if (wait > 0) delay(wait)
        Celebrations.checkOnOpen(ScheduleStore.data)
    }

    // почта: пока приложение открыто — проверяем каждую минуту
    LaunchedEffect(active) {
        if (!active) return@LaunchedEffect
        while (isActive) {
            MailWatch.checkIfEnabled()
            delay(60_000)
        }
    }

    // ссылки safu://
    val link = DeepLinks.pending.value
    LaunchedEffect(link) {
        val url = link ?: return@LaunchedEffect
        DeepLinks.pending.value = null
        // QR-код синхронизации с экрана компьютера (камера телефона открывает ссылку arktika://sync)
        ru.student.safuhub.feature.pcsync.SyncLink.parse(url)?.let { l ->
            Dialogs.alert("Связать с «${l.name}»?", "ДЗ, задачи и заметки станут общими с Арктикой на этом компьютере — по домашнему Wi‑Fi, с шифрованием.",
                AlertAction("Отмена", AlertAction.Role.CANCEL),
                AlertAction("Связать", AlertAction.Role.BOLD) { ru.student.safuhub.feature.pcsync.PCSync.pair(l) })
            return@LaunchedEffect
        }
        val uri = android.net.Uri.parse(url)
        val target = (uri.host ?: uri.schemeSpecificPart?.replace("/", "") ?: "").lowercase()
        when {
            target == "board" -> {
                if (LessonPhotos.currentSlot(ScheduleStore.data) != null) BoardRouter.camera = true else showBoards.value = true
            }
            target == "boards" -> showBoards.value = true
            // из виджета: safu://pair?subject=… — предмет с материалами, safu://photo?subject=… — фото доски в его папку
            target == "pair" && !uri.getQueryParameter("subject").isNullOrEmpty() -> BoardRouter.subject = uri.getQueryParameter("subject")
            target == "photo" && !uri.getQueryParameter("subject").isNullOrEmpty() -> {
                BoardRouter.cameraSubject = uri.getQueryParameter("subject")
                BoardRouter.camera = true
            }
            else -> {
                val dest = when {
                    target.startsWith("schedule") -> AppTab.SCHEDULE
                    target.startsWith("tasks") -> AppTab.TASKS
                    target.startsWith("files") -> AppTab.FILES
                    target.startsWith("home") -> AppTab.HOME
                    else -> null
                }
                if (dest != null) {
                    tab = if (tabs.contains(dest)) dest.raw else (tabs.firstOrNull()?.raw ?: "home")
                    Haptics.tap()
                }
            }
        }
    }

    // открыли копию .safubackup — предлагаем восстановить
    val incomingBackup = DeepLinks.backup.value
    LaunchedEffect(incomingBackup) {
        val uri = incomingBackup ?: return@LaunchedEffect
        DeepLinks.backup.value = null
        Dialogs.alert("Восстановить из копии?", "Настройки и данные на этом телефоне заменятся данными из копии. Приложение перезапустится.",
            AlertAction("Отмена", AlertAction.Role.CANCEL),
            AlertAction("Восстановить", AlertAction.Role.DESTRUCTIVE) {
                AppScope.launch {
                    Dialogs.showToast("Восстанавливаю…", "arrow.uturn.backward.circle.fill")
                    val r = withContext(Dispatchers.IO) {
                        runCatching {
                            val f = BackupManager.copyToTemp(uri) ?: error("Не удалось открыть файл")
                            try { BackupManager.restore(f) } finally { f.delete() }
                        }
                    }
                    r.onSuccess { n ->
                        Dialogs.alert("Готово", "Настройки восстановлены, файлов: $n.",
                            AlertAction("Перезапустить", AlertAction.Role.BOLD) { BackupManager.restartApp(App.ctx) })
                    }.onFailure { e -> Dialogs.alert("Не получилось", e.message ?: "Это не резервная копия Арктики") }
                }
            })
    }

    // поделились файлами — кладём во «Входящие» и открываем «Файлы»
    val incomingFiles = DeepLinks.shared.value
    LaunchedEffect(incomingFiles) {
        val list = incomingFiles ?: return@LaunchedEffect
        DeepLinks.shared.value = null
        val n = withContext(Dispatchers.IO) { ru.student.safuhub.data.FileService.importShared(list) }
        if (n > 0) {
            Dialogs.showToast("Сохранено во «Входящие»: $n", "tray.fill")
            DeepLinks.pending.value = "safu://files"
        }
    }

    // нажали на уведомление
    val info = DeepLinks.notification.value
    LaunchedEffect(info) {
        val map = info ?: return@LaunchedEffect
        DeepLinks.notification.value = null
        if (map.containsKey(MailRouter.key)) {
            tab = AppTab.HOME.raw
            MailRouter.pending = true
        }
        // уведомление о ДЗ — сразу его карточка; «Что задали?» — запись ДЗ с этой парой
        map[ru.student.safuhub.data.HWNotifier.idExtra]?.let { id ->
            ru.student.safuhub.data.HomeworkStore.load()
            ru.student.safuhub.data.HomeworkStore.item(id)?.let { ru.student.safuhub.data.HomeworkRouter.show(it) }
        }
        map[ru.student.safuhub.data.HWAsk.subjectExtra]?.let { subj ->
            val start = map[ru.student.safuhub.data.HWAsk.startExtra]?.toLongOrNull()?.let { Instant.ofEpochSecond(it) }
            val slot = start?.let { ru.student.safuhub.data.HWPlanner.slot(subj, it, ScheduleStore.data) }
            ru.student.safuhub.data.HomeworkRouter.new(slot = slot, subject = subj)
        }
        val subject = map[BoardRouter.subjectKey]
        if (subject != null) {
            val start = map[BoardRouter.startKey]?.toDoubleOrNull()?.let { Instant.ofEpochMilli((it * 1000).toLong()) }
            BoardRouter.target = BoardRouter.Target(subject, start)
        }
    }

    val camera = rememberCamera { file ->
        BoardRouter.camera = false
        val chosen = BoardRouter.cameraSubject
        BoardRouter.cameraSubject = null
        val subject = chosen ?: LessonPhotos.currentSlot(ScheduleStore.data)?.lesson?.subject
        if (file != null && subject != null && BoardPhoto.save(file, subject) != null) Haptics.success()
        file?.delete()
    }
    LaunchedEffect(BoardRouter.camera) {
        if (BoardRouter.camera) {
            camera.open()
            BoardRouter.camera = false
        }
    }

    CompositionLocalProvider(LocalSheets provides sheets) {
        val appearance = remember { mutableStateOf(false) }
        LaunchedEffect(appearanceOpen) { appearance.value = appearanceOpen }
        LaunchedEffect(appearance.value) { if (!appearance.value && appearanceOpen) appearanceOpen = false }
        SheetBinding(appearance) { AppearanceSheet() }

        val boardTarget = remember { mutableStateOf<BoardRouter.Target?>(null) }
        LaunchedEffect(BoardRouter.target) { boardTarget.value = BoardRouter.target }
        LaunchedEffect(boardTarget.value) { if (boardTarget.value == null) BoardRouter.target = null }
        SheetItem(boardTarget) { t -> DoneSheet { BoardBatchScreen(LessonPhotos.batchFor(t, ScheduleStore.data)) } }
        SheetBinding(showBoards) { DoneSheet { BoardBatchesListScreen(null) } }
        SheetBinding(showSync) { DoneSheet { ru.student.safuhub.feature.pcsync.PCSyncScreen() } }
        val widgetSubject = remember { mutableStateOf<String?>(null) }
        LaunchedEffect(BoardRouter.subject) { widgetSubject.value = BoardRouter.subject }
        LaunchedEffect(widgetSubject.value) { if (widgetSubject.value == null) BoardRouter.subject = null }
        SheetItem(widgetSubject) { s -> ru.student.safuhub.screens.subjects.SubjectSheet(s) }
        ru.student.safuhub.screens.homework.HomeworkRoot()
        // сайты — вкладками (SiteTabsLayer ниже), а не листом
        // запись лекции — поверх всего приложения, возвращается и после пересоздания экрана
        SheetBinding(ru.student.safuhub.feature.lectures.LectureRecorder.screen, full = true) { ru.student.safuhub.feature.lectures.RecorderScreen() }
        val registration = remember { mutableStateOf(false) }
        val regWanted = !showSplash && (registering || onboardingAgain)
        LaunchedEffect(regWanted) { registration.value = regWanted }
        LaunchedEffect(registration.value) {
            if (!registration.value && regWanted) { registering = false; onboardingAgain = false }
        }
        SheetBinding(registration, full = true) {
            RegistrationScreen(canClose = onboardingAgain && !registering) {
                // первая регистрация — потом короткая инструкция (один раз)
                if (registering) ru.student.safuhub.feature.tour.TourRouter.requestOnce()
                onboarded = true
                registering = false
                onboardingAgain = false
            }
        }
        SheetBinding(ru.student.safuhub.feature.tour.TourRouter.show, full = true) {
            ru.student.safuhub.feature.tour.OnboardingTour { ru.student.safuhub.feature.tour.TourRouter.show.value = false }
        }

        Box(Modifier.fillMaxSize().background(Ios.background)) {
            key(ThemePack.current, Brand.theme) {
                TabsHost(tabs, tab, navs, holder) { t ->
                    if (t.raw == tab) {
                        // повторное нажатие на вкладку — к началу
                        navs[t]?.popToRoot()
                    } else {
                        Haptics.tap()
                        tab = t.raw
                    }
                }
            }
            // сайты как мини-приложения: развёрнутый сайт и плашка свёрнутых над нижней панелью
            ru.student.safuhub.feature.web.SiteTabsLayer(50.dp + androidx.compose.foundation.layout.WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding())
            SheetsLayer(sheets)
            ru.student.safuhub.feature.nuke.NukeLayer()
            CelebrationOverlay(bottomPadding = 58.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding())
            AnimatedVisibility(showSplash, enter = fadeIn(tween(0)), exit = fadeOut(tween(150))) { SplashView() }
            if (privacyShield && !active && !showSplash && Build.VERSION.SDK_INT < 33) PrivacyShield()
            AppLockLayer()
            Dialogs.Layer()
        }
    }
}

/** Вкладки внизу как TabView: больше пяти — появляется «Ещё» */
@Composable
private fun TabsHost(tabs: List<AppTab>, selectedRaw: String, navs: HashMap<AppTab, Nav>,
                     holder: androidx.compose.runtime.saveable.SaveableStateHolder, onSelect: (AppTab) -> Unit) {
    val overflow = tabs.size > 5
    val barTabs = if (overflow) tabs.take(4) else tabs
    val moreTabs = if (overflow) tabs.drop(4) else emptyList()
    var moreOpen by remember { mutableStateOf(false) }
    val selected = tabs.firstOrNull { it.raw == selectedRaw } ?: tabs.first()
    val showingMore = overflow && (moreOpen || selected in moreTabs)
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            CompositionLocalProvider(LocalTabBarPadding provides 0.dp) {
                if (showingMore && moreOpen && selected !in moreTabs) {
                    holder.SaveableStateProvider("more") {
                        MoreList(moreTabs) { t -> moreOpen = false; onSelect(t) }
                    }
                } else {
                    val t = selected
                    holder.SaveableStateProvider(t.raw) {
                        val nav = navs.getOrPut(t) { Nav() }
                        NavigationStack(nav) { TabContent(t) }
                    }
                }
            }
        }
        TabBar(barTabs, if (showingMore) null else selected, overflow, showingMore,
            onSelect = { moreOpen = false; onSelect(it) },
            onMore = {
                Haptics.tap()
                if (selected in moreTabs) { navs[selected]?.popToRoot(); moreOpen = true } else moreOpen = true
            })
    }
}

@Composable
private fun TabContent(t: AppTab) {
    when (t) {
        AppTab.HOME -> HomeScreen()
        AppTab.SCHEDULE -> ScheduleScreen()
        AppTab.HOMEWORK -> ru.student.safuhub.screens.homework.HomeworkScreen()
        AppTab.TASKS -> TasksScreen()
        AppTab.FILES -> FilesTab()
        AppTab.SUBJECTS -> SubjectsScreen()
        AppTab.ATTENDANCE -> AttendanceScreen()
        AppTab.DEVELOPER -> DeveloperScreen()
        AppTab.PROFILE -> ProfileScreen()
    }
}

/** Экран «Ещё» со скрытыми вкладками */
@Composable
private fun MoreList(tabs: List<AppTab>, onSelect: (AppTab) -> Unit) {
    FormScreen("Ещё", large = true) {
        FormSection {
            for (t in tabs) link(t.title, t.icon) { onSelect(t) }
        }
    }
}

@Composable
private fun TabBar(tabs: List<AppTab>, selected: AppTab?, overflow: Boolean, moreSelected: Boolean,
                   onSelect: (AppTab) -> Unit, onMore: () -> Unit) {
    val pack = ThemePack.current
    val chrome = packChrome(pack)
    val dark = LocalDark.current
    val bg = chrome?.tabBar ?: (if (dark) Color(0xF0161618) else Color(0xF0F9F9F9))
    val normal = chrome?.tabNormal ?: Ios.gray
    val sel = chrome?.tabSelected ?: Brand.color
    Column(Modifier.fillMaxWidth().background(bg)) {
        Box(Modifier.fillMaxWidth().height(0.5.dp).background(if (dark) Color(0x33FFFFFF) else Color(0x33000000)))
        Row(Modifier.fillMaxWidth().height(50.dp)) {
            for (t in tabs) {
                TabItem(t.title, t.icon, t == selected, normal, sel, Modifier.weight(1f)) { onSelect(t) }
            }
            if (overflow) TabItem("Ещё", "ellipsis", moreSelected, normal, sel, Modifier.weight(1f)) { onMore() }
        }
        Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
    }
}

@Composable
private fun TabItem(title: String, icon: String, selected: Boolean, normal: Color, sel: Color, modifier: Modifier, onClick: () -> Unit) {
    val scale by animateFloatAsState(if (selected) 1f else 0.94f, spring(dampingRatio = 0.6f, stiffness = Spring.StiffnessMedium), label = "tab")
    Column(
        modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, null) { onClick() }.padding(top = 5.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        SfIcon(icon, size = 25.dp, tint = if (selected) sel else normal, modifier = Modifier.graphicsLayer { scaleX = scale; scaleY = scale })
        Text(title, style = ft(10f, FontWeight.Medium), color = if (selected) sel else normal, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Шторка поверх приложения, когда оно не на экране */
@Composable
fun PrivacyShield() {
    Box(Modifier.fillMaxSize().background(if (LocalDark.current) Color(0xF2202022) else Color(0xF2F4F4F6))
        .clickable(remember { MutableInteractionSource() }, null) {}, contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SfIcon("snowflake", size = 52.dp, tint = Color.White, modifier = Modifier.gradientTint(Brand.gradient))
            Text("Арктика", style = ft(Ts.title3, FontWeight.ExtraBold, Design.ROUNDED), color = Ios.label)
        }
    }
}

@Composable
fun SplashView() {
    val spin = if (ValueAnimator.areAnimatorsEnabled()) {
        rememberInfiniteTransition(label = "launch-snowflake").animateFloat(
            initialValue = 0f, targetValue = 360f,
            animationSpec = infiniteRepeatable(tween(durationMillis = 1400, easing = LinearEasing)),
            label = "launch-snowflake-rotation",
        )
    } else null
    Box(Modifier.fillMaxSize().background(Ios.background).clickable(remember { MutableInteractionSource() }, null) {},
        contentAlignment = Alignment.Center) {
        AmbientBackground()
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
            SfIcon("snowflake", size = 72.dp, tint = Color.White, modifier = Modifier.graphicsLayer {
                rotationZ = spin?.value ?: 0f
            }.gradientTint(Brand.gradient))
            Text("Арктика", style = ft(36f, FontWeight.ExtraBold, Design.ROUNDED), color = Ios.label)
            Text("всё для учёбы в одном месте", style = ft(Ts.subheadline), color = Ios.secondaryLabel)
            Text("by @${Developer.telegram}", style = ft(Ts.caption2, FontWeight.Bold), color = Brand.color)
            Text("версия ${App.version}", style = ft(Ts.caption, FontWeight.SemiBold), color = Ios.secondaryLabel)
        }
    }
}
