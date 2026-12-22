import SwiftUI
import UIKit

/// Keep one native search bar mounted while the recommendations collapse.
/// UIKit owns the search icon, clear button, keyboard and Cancel affordance.
struct TutorStartSearchBar: UIViewRepresentable {
    @Binding var text: String
    @Binding var editing: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UISearchBar {
        let bar = UISearchBar()
        bar.searchBarStyle = .minimal
        bar.placeholder = "Search topics and concepts"
        bar.searchTextField.autocorrectionType = .no
        bar.searchTextField.autocapitalizationType = .none
        bar.searchTextField.clearButtonMode = .always
        bar.delegate = context.coordinator
        return bar
    }

    func updateUIView(_ bar: UISearchBar, context: Context) {
        context.coordinator.parent = self
        if bar.text != text { bar.text = text }
        if bar.showsCancelButton != editing {
            bar.setShowsCancelButton(editing, animated: !reduceMotion && !context.transaction.disablesAnimations)
        }
        if !editing && bar.searchTextField.isFirstResponder {
            context.coordinator.endSearchAfterUpdate(bar)
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UISearchBar, context: Context) -> CGSize? {
        guard let width = proposal.width else { return nil }
        let fitting = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: fitting.height)
    }

    static func dismantleUIView(_ bar: UISearchBar, coordinator: Coordinator) {
        bar.delegate = nil
    }

    @MainActor final class Coordinator: NSObject, UISearchBarDelegate {
        var parent: TutorStartSearchBar
        private var dismissalPending = false
        init(_ parent: TutorStartSearchBar) { self.parent = parent }

        func endSearchAfterUpdate(_ bar: UISearchBar) {
            guard !dismissalPending else { return }
            dismissalPending = true
            // Resigning asks the SwiftUI host for its next responder.
            // During updateUIView that re-enters the same view graph.
            Task { @MainActor [weak self, weak bar] in
                guard let self else { return }
                self.dismissalPending = false
                guard let bar, bar.delegate === self, !self.parent.editing,
                      bar.searchTextField.isFirstResponder else { return }
                bar.searchTextField.resignFirstResponder()
            }
        }

        func searchBarTextDidBeginEditing(_ searchBar: UISearchBar) {
            parent.editing = true
        }

        func searchBarTextDidEndEditing(_ searchBar: UISearchBar) {
            if parent.editing { parent.editing = false }
        }

        func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
            if parent.text != searchText { parent.text = searchText }
        }

        func searchBarSearchButtonClicked(_ searchBar: UISearchBar) {
            searchBar.searchTextField.resignFirstResponder()
        }

        func searchBarCancelButtonClicked(_ searchBar: UISearchBar) {
            parent.text = ""
            searchBar.text = ""
            searchBar.searchTextField.resignFirstResponder()
        }
    }
}
