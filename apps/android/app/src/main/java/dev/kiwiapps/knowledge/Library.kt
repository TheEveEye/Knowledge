package dev.kiwiapps.knowledge

import android.icu.text.Collator
import android.icu.text.RuleBasedCollator
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal data class Subject(val id: UUID, val name: String, val createdAt: String)
internal data class Topic(val id: UUID, val name: String, val children: List<Topic>, val concepts: List<Concept>) {
    val count: Int = concepts.size + children.sumOf { it.count }
}

internal data class Fact(val label: String, val statement: String, val qualifications: String)

internal data class Concept(
    val id: UUID,
    val name: String,
    val explanation: String,
    val aliases: List<String>,
    val path: String,
    val locked: Boolean,
    val reason: String?,
    val facts: List<Fact>,
) {
    private val searchText = listOf(name, aliases.joinToString(" "), path).joinToString(" ")
    fun matches(query: String) = searchText.contains(query, ignoreCase = true)
}

internal class Snapshot(
    val id: UUID,
    val topics: List<Topic>,
    val unsorted: List<Concept>,
    val concepts: List<Concept>,
    val topicIDs: Set<UUID>,
) {
    companion object {
        fun parse(id: UUID, entries: JSONArray): Snapshot {
            val groups = entries.objects().filterNot { it.getBoolean("isRetired") }.groupBy {
                require(it.id("subjectID") == id)
                it.getString("kind")
            }
            val order = (Collator.getInstance() as RuleBasedCollator).apply { numericCollation = true }
            val folders = groups["topic"].orEmpty()
                .sortedWith(compareBy<JSONObject> { it.fields.optInt("sortOrder") }
                    .thenBy(order) { it.fields.getString("name") }.thenBy { it.getString("id") })
                .groupBy { it.fields.optionalID("parentID") }
            val placements = groups["placement"].orEmpty().associate {
                it.fields.id("conceptID") to it.fields
            }
            val facts = groups["fact"].orEmpty().map { it.fields }.groupBy { it.id("conceptID") }

            // Match TopicLibraryIndex. Missing, cyclic and too-deep placements stay visible in Unsorted.
            val paths = mutableMapOf<UUID, String>()
            val members = mutableMapOf<UUID?, MutableList<Concept>>()
            fun index(parent: UUID?, depth: Int) {
                if (depth == 3) return
                for (folder in folders[parent].orEmpty()) {
                    val topicID = folder.id()
                    val name = folder.fields.getString("name")
                    paths[topicID] = paths[parent]?.let { "$it › $name" } ?: name
                    index(topicID, depth + 1)
                }
            }
            index(null, 0)
            val concepts = groups["concept"].orEmpty()
                .sortedWith(compareBy(order) { it.fields.getString("name") })
                .map { entry ->
                    val conceptID = entry.id()
                    val fields = entry.fields
                    val name = fields.getString("name")
                    val placement = placements[conceptID]
                    val topicID = placement?.optionalID("topicID")?.takeIf { it in paths }
                    val aliases = fields.optJSONArray("aliases") ?: JSONArray()
                    val names = List(aliases.length()) { aliases.getString(it).trim() }
                        .filter { it.isNotBlank() && !it.equals(name, ignoreCase = true) }
                        .distinctBy { it.lowercase() }
                    val conceptFacts = facts[conceptID].orEmpty().map { fact ->
                        val label = listOfNotNull(fact.text("kind"), fact.text("origin"))
                            .joinToString(" · ") { it.replaceFirstChar(Char::uppercase) }
                        Fact(label, fact.getString("statement"), fact.text("qualifications").orEmpty())
                    }
                    Concept(
                        conceptID, name, fields.getString("explanation"), names,
                        paths[topicID] ?: "Unsorted", placement?.optBoolean("isLocked") == true,
                        placement?.text("reason")?.takeIf { topicID == null }, conceptFacts,
                    ).also { members.getOrPut(topicID) { mutableListOf() }.add(it) }
                }
            fun branches(parent: UUID?): List<Topic> = folders[parent].orEmpty().mapNotNull { folder ->
                val key = folder.id()
                if (key !in paths) null else Topic(
                    key, folder.fields.getString("name"), branches(key), members[key].orEmpty()
                )
            }
            return Snapshot(id, branches(null), members[null].orEmpty(), concepts, paths.keys)
        }
    }
}

internal fun JSONObject.id(field: String = "id"): UUID = UUID.fromString(getString(field))
internal fun JSONArray.objects() = List(length()) { getJSONObject(it) }
private val JSONObject.fields get() = getJSONObject("fields")
private fun JSONObject.text(key: String) = if (isNull(key)) null else getString(key).ifBlank { null }
private fun JSONObject.optionalID(key: String) = text(key)?.let { runCatching { UUID.fromString(it) }.getOrNull() }
