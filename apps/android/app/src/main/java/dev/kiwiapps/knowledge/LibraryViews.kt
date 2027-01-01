@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class, androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package dev.kiwiapps.knowledge

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.input.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.util.UUID
import kotlinx.coroutines.launch

@Composable
private fun Page(title: String, back: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {},
                 content: LazyListScope.() -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        val safe = if (maxWidth < 600.dp) 16.dp else 24.dp
        val largeText = LocalDensity.current.fontScale > 1.15f || title.length > 18 || maxWidth < 340.dp
        val headingStyle = if (maxWidth < 360.dp && LocalDensity.current.fontScale > 1.3f)
            MaterialTheme.typography.headlineMedium else MaterialTheme.typography.displaySmall
        val scroll = if (largeText) TopAppBarDefaults.pinnedScrollBehavior()
            else TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
        val navigation: @Composable () -> Unit = {
            if (back != null) IconButton(onClick = back, shapes = IconButtonDefaults.shapes()) {
                Icon(painterResource(R.drawable.arrow_back), "Back")
            }
        }
        Scaffold(modifier = Modifier.widthIn(max = 468.dp).nestedScroll(scroll.nestedScrollConnection),
            topBar = {
                if (largeText) TopAppBar(title = {
                    if (scroll.state.overlappedFraction > 0.9f) {
                        Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }, navigationIcon = navigation, actions = actions, scrollBehavior = scroll)
                else LargeFlexibleTopAppBar(title = {
                    Text(title, Modifier.semantics { heading() }, fontWeight = FontWeight.Bold)
                }, navigationIcon = navigation, actions = actions, scrollBehavior = scroll)
            }) { padding ->
            LazyColumn(
                Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding(),
                contentPadding = PaddingValues(start = safe, end = safe, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(ListItemDefaults.SegmentedGap),
            ) {
                if (largeText) item {
                    Text(title, Modifier.padding(top = 12.dp, bottom = 16.dp).semantics { heading() },
                        style = headingStyle, fontWeight = FontWeight.Bold)
                }
                content()
            }
        }
    }
}

@Composable
private fun Actions(description: String, icon: Int, items: List<Pair<String, () -> Unit>>) {
    var shown by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { shown = true }, shapes = IconButtonDefaults.shapes()) {
            Icon(painterResource(icon), description, Modifier.size(if (icon == R.drawable.account_circle) 28.dp else 24.dp))
        }
        DropdownMenuPopup(expanded = shown, onDismissRequest = { shown = false }) {
            DropdownMenuGroup(shapes = MenuDefaults.groupShape(0, 1)) {
                items.forEachIndexed { i, (label, action) ->
                    DropdownMenuItem(text = { Text(label) }, shape = MenuDefaults.itemShape(i, items.size).shape,
                        onClick = { shown = false; action() })
                }
            }
        }
    }
}

@Composable
private fun Section(label: String) {
    Text(label, Modifier.padding(start = 16.dp, top = 24.dp, bottom = 8.dp).semantics { heading() },
        style = MaterialTheme.typography.titleSmallEmphasized, color = MaterialTheme.colorScheme.primary)
}

@Composable
internal fun Subjects(subjects: List<Subject>, active: UUID?, signOut: () -> Unit, open: (UUID) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Page("Knowledge", actions = {
        Actions("Account", R.drawable.account_circle, listOf("Sign out of Knowledge" to signOut))
    }) {
        item { Section("Subjects") }
        if (subjects.isEmpty()) item { Text("No subjects yet", Modifier.padding(16.dp)) }
        itemsIndexed(subjects, key = { _, subject -> subject.id }) { index, subject ->
            val selected = active == subject.id
            SegmentedListItem(
                onClick = { open(subject.id) },
                modifier = Modifier.semantics { this.selected = selected },
                shapes = ListItemDefaults.segmentedShapes(index, subjects.size),
                colors = ListItemDefaults.segmentedColors(containerColor =
                    if (selected) colors.secondaryContainer else colors.surfaceContainerHigh),
                contentPadding = PaddingValues(16.dp),
                leadingContent = {
                    Surface(shape = CircleShape, color = colors.primaryContainer) {
                        Icon(painterResource(if (selected) R.drawable.check else R.drawable.auto_stories),
                            null, Modifier.padding(12.dp), tint = colors.onPrimaryContainer)
                    }
                },
            ) {
                Text(subject.name, style = MaterialTheme.typography.titleMediumEmphasized,
                    color = if (selected) colors.onSecondaryContainer else colors.onSurface)
            }
        }
    }
}

@Composable
internal fun Unavailable(message: String, back: (() -> Unit)?) {
    Page(message, back) {}
}

@Composable
internal fun SubjectScreen(
    model: KnowledgeModel, id: UUID, back: (() -> Unit)?, current: UUID?, read: (UUID) -> Unit,
) {
    val subject = model.subjects?.find { it.id == id }
    val data = model.snapshot?.takeIf { it.id == id }
    when {
        subject == null && model.subjects != null -> Unavailable("Subject unavailable", back)
        data == null || subject == null -> Waiting("Loading subject…")
        else -> key(id) { Outline(subject.name, data, model.expanded, model::expand, back, current, read) }
    }
}

private data class Entry(val depth: Int, val folder: Topic? = null, val item: Concept? = null)

private fun rows(root: Topic, expanded: Set<UUID>): List<Entry> = buildList {
    fun visit(topic: Topic, depth: Int) {
        add(Entry(depth, folder = topic))
        if (topic.id !in expanded) return
        topic.children.forEach { visit(it, depth + 1) }
        topic.concepts.forEach { add(Entry(depth + 1, item = it)) }
        if (topic.children.isEmpty() && topic.concepts.isEmpty()) add(Entry(depth + 1))
    }
    visit(root, 0)
}

@Composable
private fun Outline(
    title: String, data: Snapshot, expanded: Set<UUID>, expand: (Set<UUID>) -> Unit,
    back: (() -> Unit)?, current: UUID?, read: (UUID) -> Unit,
) {
    val groups = remember(data, expanded) { data.topics.map { rows(it, expanded) } }
    Page(title, back, actions = {
        if (data.topics.isNotEmpty()) Actions("Subject", R.drawable.more_vert, listOf(
            "Expand all" to { expand(data.topicIDs) },
            "Collapse all" to { expand(emptySet()) }))
    }) {
        if (data.concepts.isNotEmpty()) item { Lookup(data.concepts, read) }
        if (groups.isNotEmpty()) item { Section("Topics") }
        groups.forEachIndexed { index, group ->
            if (index > 0) item { Spacer(Modifier.height(16.dp)) }
            itemsIndexed(group, key = { i, row -> row.folder?.id ?: row.item?.id ?: "empty-$index-$i" }) { i, row ->
                val shapes = ListItemDefaults.segmentedShapes(i, group.size)
                val concept = row.item
                val topic = row.folder
                if (topic != null) {
                    val active = topic.id in expanded
                    Folder(topic, row.depth, active, shapes) {
                        expand(if (active) expanded - topic.id else expanded + topic.id)
                    }
                } else if (concept != null) {
                    Term(concept, row.depth, shapes, current == concept.id) { read(concept.id) }
                } else Text("No concepts yet", Modifier.padding(16.dp))
            }
        }
        if (data.unsorted.isNotEmpty()) {
            item { Section("Unsorted · ${data.unsorted.size}") }
            itemsIndexed(data.unsorted, key = { _, term -> term.id }) { i, term ->
                Term(term, 0, ListItemDefaults.segmentedShapes(i, data.unsorted.size), term.id == current) {
                    read(term.id)
                }
            }
        } else if (groups.isEmpty()) {
            item { Section("Concepts") }
            item { Text("No concepts yet", Modifier.padding(16.dp)) }
        }
    }
}

@Composable
private fun Folder(topic: Topic, depth: Int, active: Boolean, shapes: ListItemShapes,
                   modifier: Modifier = Modifier, toggle: () -> Unit) {
    val c = MaterialTheme.colorScheme
    val highlighted = active && depth == 0
    val ink = if (highlighted) c.onPrimaryContainer else c.onSurface
    val hint = if (highlighted) c.onPrimaryContainer else c.onSurfaceVariant
    val surface = if (highlighted) c.primaryContainer else c.surfaceContainerHigh
    val offset = if (LocalDensity.current.fontScale > 1.15f) 12 else 24
    SegmentedListItem(onClick = toggle, shapes = shapes,
        modifier = modifier.semantics {
            stateDescription = if (active) "Expanded" else "Collapsed"
            if (active) collapse { toggle(); true } else expand { toggle(); true }
        },
        contentPadding = PaddingValues(start = (16 + depth * offset).dp, top = 12.dp, end = 16.dp, bottom = 12.dp),
        colors = ListItemDefaults.segmentedColors(containerColor = surface, contentColor = ink,
            leadingContentColor = if (highlighted) ink else c.primary, trailingContentColor = hint),
        leadingContent = if (depth > 0 && LocalDensity.current.fontScale > 1.3f) null else { {
            val folder = when {
                highlighted -> R.drawable.folder_open_filled
                active -> R.drawable.folder_open
                else -> R.drawable.folder
            }
            Icon(painterResource(folder), null)
        } },
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(topic.count.toString(), style = MaterialTheme.typography.labelLarge)
                Icon(painterResource(if (active) R.drawable.expand_less else R.drawable.expand_more), null)
            }
        }) {
        Text(topic.name, style = if (depth == 0) MaterialTheme.typography.titleMediumEmphasized
            else MaterialTheme.typography.titleMedium)
    }
}

@Composable
private fun Term(term: Concept, depth: Int, shapes: ListItemShapes, selected: Boolean,
                 modifier: Modifier = Modifier, go: () -> Unit) {
    val c = MaterialTheme.colorScheme
    val offset = if (LocalDensity.current.fontScale > 1.15f) 12 else 24
    val start = when {
        depth == 0 -> 16
        LocalDensity.current.fontScale > 1.3f -> 16 + depth * 8
        else -> 16 + (depth - 1) * offset + 48
    }
    SegmentedListItem(onClick = go, shapes = shapes, modifier = modifier.semantics { this.selected = selected },
        contentPadding = PaddingValues(start = start.dp, top = 12.dp, end = 16.dp, bottom = 12.dp),
        colors = ListItemDefaults.segmentedColors(
            containerColor = if (selected) c.secondaryContainer else c.surfaceContainer,
            contentColor = if (selected) c.onSecondaryContainer else c.onSurface,
            supportingContentColor = if (selected) c.onSecondaryContainer else c.onSurfaceVariant),
        trailingContent = if (selected) { { Icon(painterResource(R.drawable.check), "Selected", tint = c.onSecondaryContainer) } } else null,
        supportingContent = {
            Column {
                Text(term.explanation, style = MaterialTheme.typography.bodyMedium,
                    maxLines = 2, overflow = TextOverflow.Ellipsis)
                term.reason?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            }
        }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(term.name, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleMediumEmphasized)
            if (term.locked) Icon(painterResource(R.drawable.lock), "Placement locked", Modifier.size(16.dp))
        }
    }
}

@Composable
private fun Lookup(terms: List<Concept>, read: (UUID) -> Unit) {
    val state = rememberContainedSearchBarState()
    val query = rememberTextFieldState()
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val touch = LocalInputModeManager.current.inputMode == InputMode.Touch
    val prompt = if (LocalDensity.current.fontScale > 1.5f) "Search" else "Find a concept or alias"
    LaunchedEffect(state.currentValue) {
        if (state.currentValue == SearchBarValue.Collapsed) query.clearText()
    }
    val input: @Composable () -> Unit = {
        SearchBarDefaults.InputField(textFieldState = query, searchBarState = state,
            // Restoring pane focus in touch mode must not open the search overlay.
            modifier = Modifier.focusProperties {
                canFocus = !touch || state.targetValue == SearchBarValue.Expanded
            },
            onSearch = { focus.clearFocus() }, placeholder = { Text(prompt) },
            leadingIcon = {
                if (state.currentValue == SearchBarValue.Collapsed) Icon(painterResource(R.drawable.search), null)
                else IconButton(onClick = { scope.launch { state.animateToCollapsed() } }) {
                    Icon(painterResource(R.drawable.arrow_back), "Back")
                }
            },
            trailingIcon = {
                if (query.text.isNotEmpty()) IconButton(onClick = { query.clearText() }) {
                    Icon(painterResource(R.drawable.close), "Clear search")
                }
            })
    }
    val results: @Composable ColumnScope.() -> Unit = {
        val q = query.text.toString().trim()
        val matches = remember(terms, q) { terms.filter { it.matches(q) } }
        LazyColumn(Modifier.fillMaxWidth().imePadding(), contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(ListItemDefaults.SegmentedGap)) {
            item { Section("Concepts · ${matches.size}") }
            if (matches.isEmpty()) item { Text("No results for “$q”", Modifier.padding(16.dp)) }
            itemsIndexed(matches, key = { _, term -> term.id }) { index, item ->
                SegmentedListItem(onClick = { scope.launch { state.animateToCollapsed(); read(item.id) } },
                    shapes = ListItemDefaults.segmentedShapes(index, matches.size),
                    supportingContent = { Text(item.path) }) { Text(item.name) }
            }
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp)) {
        val colors = SearchBarDefaults.containedColors(state)
        SearchBar(state = state, inputField = input, colors = colors, modifier = Modifier.fillMaxWidth())
        if (maxWidth < 400.dp) ExpandedFullScreenContainedSearchBar(state, input, content = results)
        else ExpandedDockedSearchBarWithGap(state, input, colors = colors, content = results)
    }
}

@Composable
internal fun Reading(concept: Concept, back: (() -> Unit)?) {
    val colors = MaterialTheme.colorScheme
    val style = MaterialTheme.typography
    Page(concept.name, back) {
        item {
            SelectionContainer {
                Column {
                    Text(concept.explanation, Modifier.padding(top = 8.dp), style = style.titleLarge)
                    if (concept.aliases.isNotEmpty()) {
                        Text("Also known as: " + concept.aliases.joinToString(", "),
                            Modifier.padding(top = 12.dp), style = style.bodyMedium, color = colors.onSurfaceVariant)
                    }
                    Section("Topic")
                    SegmentedListItem(shapes = ListItemDefaults.segmentedShapes(0, 1),
                        leadingContent = { Icon(painterResource(R.drawable.folder), null, tint = colors.primary) },
                        colors = ListItemDefaults.segmentedColors(containerColor = colors.surfaceContainerHigh)) {
                        Text(concept.path, style = style.bodyLarge)
                    }
                }
            }
        }
        if (concept.facts.isNotEmpty()) item { Section("Facts") }
        itemsIndexed(concept.facts) { index, fact ->
            SelectionContainer {
                SegmentedListItem(shapes = ListItemDefaults.segmentedShapes(index, concept.facts.size),
                    contentPadding = PaddingValues(16.dp),
                    colors = ListItemDefaults.segmentedColors(containerColor = colors.surfaceContainer)) {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (fact.label.isNotEmpty()) Text(fact.label, style = style.titleSmallEmphasized)
                        Text(fact.statement, style = style.bodyLarge)
                        if (fact.qualifications.isNotEmpty()) Text(fact.qualifications,
                            style = style.bodyMedium, color = colors.onSurfaceVariant)
                    }
                }
            }
        }
    }
}
