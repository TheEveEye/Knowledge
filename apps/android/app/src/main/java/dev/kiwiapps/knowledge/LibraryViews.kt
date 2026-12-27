package dev.kiwiapps.knowledge

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import java.util.UUID

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Page(
    title: String,
    back: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    bottomBar: @Composable () -> Unit = {},
    content: LazyListScope.() -> Unit,
) {
    val list = rememberLazyListState()
    val collapsed by remember { derivedStateOf { list.firstVisibleItemIndex > 0 } }
    Scaffold(
        containerColor = MaterialTheme.colorScheme.surface,
        topBar = {
            TopAppBar(
                title = { if (collapsed) Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = {
                    if (back != null) IconButton(onClick = back) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back")
                    }
                },
                actions = actions,
            )
        },
        bottomBar = bottomBar,
    ) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding),
            state = list, contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
        ) {
            item {
                Text(title, Modifier.padding(bottom = 10.dp).semantics { heading() },
                    style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
            }
            content()
        }
    }
}

@Composable
internal fun LibraryScreen(model: KnowledgeModel, open: (UUID) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    val subjects = model.subjects
    Page("Knowledge", actions = {
        IconButton(onClick = { menu = true }) { Icon(Icons.Default.AccountCircle, "Account") }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(text = { Text("Sign out of Knowledge") }, onClick = {
                menu = false
                model.signOut()
            })
        }
    }) {
        if (subjects == null) {
            item { Waiting("Loading library…") }
        } else {
            section("Subjects")
            if (subjects.isEmpty()) emptyRow("No subjects yet")
            itemsIndexed(subjects, key = { _, subject -> subject.id }) { index, subject ->
                GroupRow(index, subjects.size, 56.dp) {
                    ListItem(
                        headlineContent = { Text(subject.name) },
                        leadingContent = { LibraryIcon(R.drawable.book) },
                        trailingContent = { Chevron() },
                        modifier = Modifier.clickable { open(subject.id) },
                        colors = rowColors(),
                    )
                }
            }
        }
    }
}

@Composable
internal fun SubjectScreen(model: KnowledgeModel, id: UUID, back: () -> Unit, open: (UUID) -> Unit) {
    val subject = model.subjects?.find { it.id == id }
    val snapshot = model.snapshot?.takeIf { it.id == id }
    if (subject == null && model.subjects != null) {
        Unavailable("Subject unavailable", back)
        return
    }
    var menu by remember { mutableStateOf(false) }
    var search by rememberSaveable { mutableStateOf("") }
    val query = search.trim()
    val focus = LocalFocusManager.current
    val exit = { if (search.isNotEmpty()) { search = ""; focus.clearFocus() } else back() }
    BackHandler(enabled = search.isNotEmpty()) { exit() }
    val showConcept: (Concept) -> Unit = { focus.clearFocus(); open(it.id) }
    Page(subject?.name.orEmpty(), exit, actions = {
        if (snapshot != null && snapshot.topics.isNotEmpty() && query.isEmpty()) {
            IconButton(onClick = { menu = true }) { Icon(Icons.Default.MoreVert, "Subject") }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(text = { Text("Expand all") }, onClick = {
                    model.expand(snapshot.topicIDs)
                    menu = false
                })
                DropdownMenuItem(text = { Text("Collapse all") }, onClick = {
                    model.expand(emptySet())
                    menu = false
                })
            }
        }
    }, bottomBar = {
        if (snapshot != null && snapshot.concepts.isNotEmpty()) {
            TextField(
                value = search, onValueChange = { search = it },
                modifier = Modifier.fillMaxWidth().navigationBarsPadding().imePadding()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                placeholder = { Text("Find a concept or alias") },
                leadingIcon = { Icon(Icons.Default.Search, null) },
                trailingIcon = if (search.isEmpty()) null else {
                    { IconButton(onClick = { search = "" }) { Icon(Icons.Default.Clear, "Clear search") } }
                },
                shape = CircleShape, colors = fieldColors(), singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
            )
        }
    }) {
        when {
            snapshot == null -> item { Waiting("Loading subject…") }
            query.isNotEmpty() -> {
                val matches = snapshot.concepts.filter { it.matches(query) }
                section("Concepts · ${matches.size}")
                if (matches.isEmpty()) emptyRow("No results for “$query”")
                conceptRows(matches, showConcept, showPath = true)
            }
            else -> {
                if (snapshot.topics.isNotEmpty()) {
                    section("Topics")
                    val rows = visibleRows(snapshot.topics, model.expanded)
                    itemsIndexed(rows, key = { _, row -> row.key }) { index, row ->
                        val inset = (20 * row.depth).dp
                        GroupRow(index, rows.size, inset + if (row.topic != null) 56.dp else 16.dp) {
                            when {
                                row.topic != null -> TopicRow(row.topic, inset, row.topic.id in model.expanded) {
                                    val expanded = model.expanded
                                    val key = row.topic.id
                                    model.expand(if (key in expanded) expanded - key else expanded + key)
                                }
                                row.concept != null -> ConceptRow(row.concept, inset, false, showConcept)
                                else -> BodyText("No concepts yet", secondary = true, inset = inset)
                            }
                        }
                    }
                }
                if (snapshot.unsorted.isNotEmpty()) {
                    section("Unsorted · ${snapshot.unsorted.size}")
                    conceptRows(snapshot.unsorted, showConcept)
                }
                if (snapshot.concepts.isEmpty() && snapshot.topics.isEmpty()) {
                    section("Concepts")
                    emptyRow("No concepts yet")
                }
            }
        }
    }
}

// Flatten only the open branches so the list can recycle individual rows.
private data class Entry(val key: String, val depth: Int, val topic: Topic? = null, val concept: Concept? = null)

private fun visibleRows(topics: List<Topic>, expanded: Set<UUID>): List<Entry> = buildList {
    fun visit(topic: Topic, depth: Int) {
        add(Entry(topic.id.toString(), depth, topic = topic))
        if (topic.id !in expanded) return
        topic.children.forEach { visit(it, depth + 1) }
        topic.concepts.forEach { add(Entry(it.id.toString(), depth + 1, concept = it)) }
        if (topic.count == 0) add(Entry("empty-${topic.id}", depth + 1))
    }
    topics.forEach { visit(it, 0) }
}

@Composable
private fun TopicRow(topic: Topic, inset: Dp, expanded: Boolean, toggle: () -> Unit) {
    ListItem(
        headlineContent = { Text(topic.name) },
        leadingContent = { LibraryIcon(R.drawable.folder) },
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(topic.count.toString(), style = MaterialTheme.typography.bodyLarge)
                if (expanded) Icon(Icons.Default.KeyboardArrowDown, null, tint = MaterialTheme.colorScheme.onSurface)
                else Chevron()
            }
        },
        modifier = Modifier.padding(start = inset).clickable(onClick = toggle).semantics {
            stateDescription = if (expanded) "Expanded" else "Collapsed"
            if (expanded) collapse { toggle(); true } else expand { toggle(); true }
        },
        colors = rowColors(),
    )
}

private fun LazyListScope.conceptRows(concepts: List<Concept>, open: (Concept) -> Unit, showPath: Boolean = false) {
    itemsIndexed(concepts, key = { _, item -> item.id }) { index, concept ->
        GroupRow(index, concepts.size) { ConceptRow(concept, 0.dp, showPath, open) }
    }
}

@Composable
private fun ConceptRow(concept: Concept, inset: Dp, showPath: Boolean, open: (Concept) -> Unit) {
    ListItem(
        headlineContent = {
            val secondary = MaterialTheme.colorScheme.onSurfaceVariant
            Column(Modifier.padding(vertical = 3.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(concept.name, Modifier.weight(1f, fill = false), fontWeight = FontWeight.SemiBold)
                    if (concept.locked) Icon(Icons.Default.Lock, "Placement locked", Modifier.size(16.dp))
                }
                if (showPath) Text(concept.path, style = MaterialTheme.typography.bodySmall, color = secondary)
                Text(concept.explanation, color = secondary, style = MaterialTheme.typography.bodyMedium,
                    maxLines = 2, overflow = TextOverflow.Ellipsis)
                concept.reason?.let {
                    Text(it, color = secondary, style = MaterialTheme.typography.bodySmall, maxLines = 2)
                }
            }
        },
        trailingContent = { Chevron() },
        modifier = Modifier.padding(start = inset).clickable { open(concept) },
        colors = rowColors(),
    )
}

@Composable
internal fun ConceptScreen(concept: Concept, back: () -> Unit) {
    Page(concept.name, back) {
        item {
            GroupRow {
                BodyText(concept.explanation)
                if (concept.aliases.isNotEmpty()) {
                    HorizontalDivider(Modifier.padding(horizontal = 16.dp))
                    BodyText("Also known as: " + concept.aliases.joinToString(", "), secondary = true)
                }
            }
        }
        section("Topic")
        item { GroupRow { BodyText(concept.path, secondary = true) } }
        if (concept.facts.isNotEmpty()) {
            section("Facts")
            itemsIndexed(concept.facts) { index, fact ->
                GroupRow(index, concept.facts.size) {
                    SelectionContainer {
                        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (fact.label.isNotEmpty()) Text(fact.label, style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(fact.statement)
                            if (fact.qualifications.isNotEmpty()) Text(fact.qualifications,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun Unavailable(message: String, back: () -> Unit) {
    Page(message, back) {}
}

private fun LazyListScope.section(title: String) {
    item {
        Text(title, Modifier.padding(start = 16.dp, top = 20.dp, bottom = 8.dp).semantics { heading() },
            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.titleSmall)
    }
}

private fun LazyListScope.emptyRow(label: String) {
    item { GroupRow { BodyText(label, secondary = true) } }
}

@Composable
private fun GroupRow(index: Int = 0, count: Int = 1, dividerStart: Dp = 16.dp, content: @Composable () -> Unit) {
    val top = if (index == 0) 24.dp else 0.dp
    val bottom = if (index == count - 1) 24.dp else 0.dp
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(top, top, bottom, bottom))
            .background(MaterialTheme.colorScheme.surfaceContainer),
    ) {
        content()
        if (index < count - 1) HorizontalDivider(Modifier.padding(start = dividerStart, end = 16.dp))
    }
}

@Composable
private fun BodyText(text: String, secondary: Boolean = false, inset: Dp = 0.dp) {
    Text(text, Modifier.padding(start = inset).padding(horizontal = 16.dp, vertical = 14.dp),
        color = if (secondary) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)
}

@Composable
private fun LibraryIcon(resource: Int) {
    Icon(painterResource(resource), null, tint = MaterialTheme.colorScheme.secondary)
}

@Composable
private fun Chevron() {
    Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun rowColors() = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer)
