package dev.kiwiapps.knowledge

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import java.util.UUID

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val colors = if (isSystemInDarkTheme()) darkColorScheme(
                primary = Color(0xFF00DCC8), onPrimary = Color.Black,
                secondary = Color(0xFF00DCC8),
                surface = Color.Black, surfaceContainer = Color(0xFF1C1C1E),
                onSurface = Color(0xFFF4F4F6), onSurfaceVariant = Color(0xFFAEADB4),
                outlineVariant = Color(0xFF39393D),
            ) else lightColorScheme(
                primary = Color(0xFF00C7B5), onPrimary = Color.Black,
                secondary = Color(0xFF008F84),
                surface = Color(0xFFF2F2F7), surfaceContainer = Color.White,
                onSurface = Color(0xFF141417), onSurfaceVariant = Color(0xFF65656E),
                outlineVariant = Color(0xFFE2E2E7),
            )
            val type = MaterialTheme.typography
            MaterialTheme(colorScheme = colors, typography = type.copy(
                headlineLarge = type.headlineLarge.copy(fontSize = 34.sp, lineHeight = 42.sp),
                titleSmall = type.titleSmall.copy(fontSize = 16.sp, lineHeight = 22.sp),
                bodyLarge = type.bodyLarge.copy(fontSize = 17.sp),
                bodyMedium = type.bodyMedium.copy(fontSize = 15.sp),
            )) {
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
private fun LibraryNavigation(model: KnowledgeModel) {
    val nav = rememberNavController()
    val current by nav.currentBackStackEntryAsState()
    val subjectID = current?.arguments?.getString("subject")?.let(UUID::fromString)
    val back: () -> Unit = { nav.navigateUp() }

    // Subject and concept share one snapshot and a single foreground read.
    if (current != null) {
        var previous by remember { mutableStateOf<UUID?>(null) }
        LifecycleStartEffect(subjectID) {
            model.load(subjectID, refresh = previous == subjectID)
            previous = subjectID
            onStopOrDispose { model.stopReading() }
        }
    }
    val blocked = model.failure != null
    NavHost(nav, startDestination = "library",
        modifier = if (blocked) Modifier.clearAndSetSemantics {} else Modifier) {
        composable("library") {
            LibraryScreen(model) { nav.navigate("subject/$it") { launchSingleTop = true } }
        }
        composable("subject/{subject}") { entry ->
            val id = UUID.fromString(entry.arguments!!.getString("subject"))
            SubjectScreen(model, id, back) { nav.navigate("subject/$id/concept/$it") { launchSingleTop = true } }
        }
        composable("subject/{subject}/concept/{concept}") { entry ->
            val id = UUID.fromString(entry.arguments!!.getString("concept"))
            val concept = model.snapshot?.takeIf { it.id.toString() == entry.arguments?.getString("subject") }
                ?.concepts?.find { it.id == id }
            when {
                model.loading && concept == null -> Waiting("Loading subject…")
                concept == null -> Unavailable("Concept unavailable", back)
                else -> ConceptScreen(concept, back)
            }
        }
    }
    model.failure?.let { message ->
        val focus = LocalFocusManager.current
        LaunchedEffect(Unit) { focus.clearFocus() }
        Surface(Modifier.fillMaxSize()) {
            Column(
                Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text("Reconnect to Knowledge", style = MaterialTheme.typography.headlineSmall,
                    textAlign = TextAlign.Center)
                Text(message, Modifier.padding(vertical = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center)
                ActionButton("Try again", model.loading, onClick = { model.load(subjectID, refresh = true) })
                if (subjectID == null) {
                    TextButton(onClick = model::signOut, enabled = !model.loading) {
                        Text("Sign out", color = MaterialTheme.colorScheme.onSurface)
                    }
                } else {
                    TextButton(onClick = back, enabled = !model.loading) {
                        Text("Back", color = MaterialTheme.colorScheme.onSurface)
                    }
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
internal fun ActionButton(
    title: String, busy: Boolean, onClick: () -> Unit,
    modifier: Modifier = Modifier, enabled: Boolean = true,
) {
    val colors = MaterialTheme.colorScheme
    Button(
        enabled = enabled && !busy, onClick = onClick, modifier = modifier,
        colors = if (busy) ButtonDefaults.buttonColors(
            disabledContainerColor = colors.primary, disabledContentColor = colors.onPrimary,
        ) else ButtonDefaults.buttonColors(),
    ) {
        ProvideTextStyle(MaterialTheme.typography.titleMedium) {
            if (busy) ProgressLabel("Connecting…") else Text(title)
        }
    }
}

@Composable
private fun ProgressLabel(label: String) {
    Row(
        Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        CircularProgressIndicator(Modifier.size(18.dp), color = LocalContentColor.current, strokeWidth = 2.dp)
        Text(label)
    }
}
