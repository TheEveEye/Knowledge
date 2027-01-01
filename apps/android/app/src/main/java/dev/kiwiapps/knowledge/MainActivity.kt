@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class, androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package dev.kiwiapps.knowledge

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.material3.adaptive.ExperimentalMaterial3AdaptiveApi
import androidx.compose.material3.adaptive.currentWindowAdaptiveInfoV2
import androidx.compose.material3.adaptive.layout.calculatePaneScaffoldDirective
import androidx.compose.material3.adaptive.navigation.BackNavigationBehavior
import androidx.compose.material3.adaptive.navigation3.ListDetailSceneStrategy
import androidx.compose.material3.adaptive.navigation3.rememberListDetailSceneStrategy
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation3.runtime.NavKey
import androidx.navigation3.runtime.entryProvider
import androidx.navigation3.runtime.rememberNavBackStack
import androidx.navigation3.ui.NavDisplay
import com.materialkolor.PaletteStyle
import com.materialkolor.dynamicColorScheme
import com.materialkolor.dynamiccolor.ColorSpec
import java.util.UUID
import kotlinx.serialization.Serializable

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            KnowledgeTheme {
                val model: KnowledgeModel = viewModel()
                Surface(Modifier.fillMaxSize()) {
                    when {
                        model.restoring -> Waiting("Signing in to Knowledge…")
                        model.userID == null -> Login(model)
                        else -> key(model.userID) { LibraryNavigation(model) }
                    }
                }
            }
        }
    }
}

@Composable
private fun KnowledgeTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val scheme = remember(dark) { dynamicColorScheme(
        seedColor = Color(0xFF00C7B5), isDark = dark, isAmoled = false,
        style = PaletteStyle.TonalSpot, contrastLevel = 0.0, specVersion = ColorSpec.SpecVersion.SPEC_2025,
    ) }
    val type = remember {
        val flex = FontFamily(listOf(400, 500, 600, 700).map { weight ->
            Font(R.font.google_sans_flex, FontWeight(weight),
                variationSettings = FontVariation.Settings(FontVariation.weight(weight)))
        })
        Typography(fontFamily = flex)
    }
    MaterialExpressiveTheme(colorScheme = scheme, typography = type, content = content)
}

@Serializable private data object Library : NavKey
@Serializable private data class SubjectPage(val subject: String) : NavKey
@Serializable private data class ConceptPage(val concept: String) : NavKey

@OptIn(ExperimentalMaterial3AdaptiveApi::class)
@Composable
private fun LibraryNavigation(model: KnowledgeModel) {
    val stack = rememberNavBackStack(Library)
    val window = currentWindowAdaptiveInfoV2()
    val directive = calculatePaneScaffoldDirective(window)
    val wide = directive.maxHorizontalPartitions > 1 && window.windowSizeClass.isHeightAtLeastBreakpoint(480)
    val paneWidth = if (window.windowSizeClass.isWidthAtLeastBreakpoint(1200)) 412.dp else 360.dp
    val current = stack.filterIsInstance<SubjectPage>().lastOrNull()
    val first = model.subjects?.firstOrNull()?.id
    val subjectID = current?.let { UUID.fromString(it.subject) } ?: first.takeIf { wide }
    val reading = stack.last() as? ConceptPage
    val conceptID = reading?.let { UUID.fromString(it.concept) }

    // Subjects serve as detail in the library and as the list while reading.
    val strategy = rememberListDetailSceneStrategy<NavKey>(
        directive = directive.copy(maxHorizontalPartitions = if (wide) 2 else 1),
        backNavigationBehavior = if (reading == null) BackNavigationBehavior.PopUntilScaffoldValueChange
            else BackNavigationBehavior.PopLatest,
    )
    val listSize = ListDetailSceneStrategy.preferredPaneSize(width = paneWidth)
    val subjectPane = if (reading == null) ListDetailSceneStrategy.detailPane()
        else ListDetailSceneStrategy.listPane("reading") + listSize

    // One foreground read for the whole stack, including both panes on a tablet.
    var previous by remember { mutableStateOf<UUID?>(null) }
    LifecycleStartEffect(subjectID) {
        model.load(subjectID, refresh = previous == subjectID)
        previous = subjectID
        onStopOrDispose { model.stopReading() }
    }

    val back: () -> Unit = { if (stack.size > 1) stack.removeAt(stack.lastIndex) }
    fun openSubject(id: UUID) {
        if (reading != null) stack.removeAt(stack.lastIndex)
        if (current?.subject == id.toString()) return
        if (current != null) stack.removeAt(stack.lastIndex)
        stack.add(SubjectPage(id.toString()))
    }
    fun openConcept(id: UUID, concept: UUID) {
        if (conceptID == concept) return
        openSubject(id)
        stack.add(ConceptPage(concept.toString()))
    }

    val failure = model.failure
    if (failure != null) {
        // Remove the library and any open search popups until the session is verified.
        BackHandler(enabled = current != null, onBack = back)
        Reconnect(failure, model.loading, { model.load(subjectID, refresh = true) },
            if (current == null) "Sign out" else "Back", if (current == null) model::signOut else back)
        return
    }
    NavDisplay(
        backStack = stack,
        onBack = back,
        sceneStrategies = listOf(strategy),
        entryProvider = entryProvider {
            entry<Library>(metadata = ListDetailSceneStrategy.listPane {
                if (first != null) SubjectScreen(model, first, null, null) { openConcept(first, it) }
            } + listSize) {
                val subjects = model.subjects
                if (subjects == null) Waiting("Loading library…")
                else Subjects(subjects, subjectID.takeIf { wide }, model::signOut, ::openSubject)
            }
            entry<SubjectPage>(metadata = subjectPane) { page ->
                val id = UUID.fromString(page.subject)
                val showBack = !wide || reading != null
                SubjectScreen(model, id, back.takeIf { showBack }, conceptID.takeIf { wide }) {
                    openConcept(id, it)
                }
            }
            entry<ConceptPage>(metadata = ListDetailSceneStrategy.detailPane("reading")) { page ->
                val data = model.snapshot?.takeIf { it.id == subjectID }
                val concept = data?.concepts?.find { it.id.toString() == page.concept }
                val up = back.takeUnless { wide }
                when {
                    model.subjects == null || data == null && model.loading -> Waiting("Loading subject…")
                    concept == null -> Unavailable("Concept unavailable", up)
                    else -> Reading(concept, up)
                }
            }
        },
    )
}

@Composable
private fun Reconnect(message: String, busy: Boolean, retry: () -> Unit, label: String, leave: () -> Unit) {
    Surface(Modifier.fillMaxSize()) {
        Box(Modifier.safeDrawingPadding(), contentAlignment = Alignment.Center) {
            Column(
                Modifier.widthIn(max = 468.dp).verticalScroll(rememberScrollState()).padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text("Reconnect to Knowledge", style = MaterialTheme.typography.headlineSmall,
                    textAlign = TextAlign.Center)
                Text(message, Modifier.padding(vertical = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center)
                Button(
                    enabled = !busy, onClick = retry, shapes = ButtonDefaults.shapes(),
                    colors = ButtonDefaults.buttonColors(
                        disabledContainerColor = MaterialTheme.colorScheme.primary,
                        disabledContentColor = MaterialTheme.colorScheme.onPrimary,
                    ),
                ) {
                    if (busy) ProgressLabel("Connecting…") else Text("Try again")
                }
                TextButton(onClick = leave, enabled = !busy) {
                    Text(label, color = MaterialTheme.colorScheme.onSurface)
                }
            }
        }
    }
}

@Composable
internal fun Waiting(label: String) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        ProgressLabel(label)
    }
}

@Composable
private fun ProgressLabel(label: String) {
    Row(
        Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LoadingIndicator(Modifier.size(24.dp), color = LocalContentColor.current)
        Text(label)
    }
}
