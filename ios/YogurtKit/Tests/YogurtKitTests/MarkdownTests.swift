import Testing
@testable import YogurtKit

@Suite struct MarkdownTests {
    @Test func headingsBulletsAndParagraphs() {
        let md = """
        # Launch plan

        ## Decisions
        - Ship on **Friday**
          - after the review
        * Keep the beta small
        1. Write the post
        2) Tell support

        We agreed to meet again.
        Next week works.
        """
        #expect(markdownBlocks(md) == [
            .heading(level: 1, text: "Launch plan"),
            .heading(level: 2, text: "Decisions"),
            .bullet(level: 0, text: "Ship on **Friday**"),
            .bullet(level: 1, text: "after the review"),
            .bullet(level: 0, text: "Keep the beta small"),
            .numbered(number: 1, level: 0, text: "Write the post"),
            .numbered(number: 2, level: 0, text: "Tell support"),
            .paragraph("We agreed to meet again.\nNext week works."),
        ])
    }

    @Test func tasksRulesAndDeepHeadings() {
        #expect(markdownBlocks("- [ ] call Ada\n- [x] send notes\n---\n#### Small") == [
            .task(done: false, level: 0, text: "call Ada"),
            .task(done: true, level: 0, text: "send notes"),
            .rule,
            .heading(level: 3, text: "Small"),
        ])
    }

    @Test func oddInputStaysText() {
        #expect(markdownBlocks("") == [])
        #expect(markdownBlocks("   \n\n") == [])
        #expect(markdownBlocks("#hashtag and -dash") == [.paragraph("#hashtag and -dash")])
        #expect(markdownBlocks("\t- tabbed") == [.bullet(level: 1, text: "tabbed")])
    }

    @Test func checkedTasksKeepTheirCompletionInMarkdown() {
        for body in ["- [x] Sent", "- [ ] Plan\n- [X] Sent"] {
            #expect(NextSteps.find(in: markdownBlocks("## Next steps\n" + body)) == nil)
        }
    }

    @Test func structuredListsStayInMarkdown() {
        for body in ["- Prepare\n  - Check details", "- Prepare\n  - [ ] Check details",
                     "1. Prepare\n2. Send", "- Prepare\n### Details\n- Check"] {
            #expect(NextSteps.find(in: markdownBlocks("## Next steps\n" + body)) == nil)
        }
    }

    @Test func finalListOfNamesDoesNotImplyActions() {
        let blocks = markdownBlocks("## Attendees\n- **Host:** Design\n- **Guest**: Support")
        #expect(NextSteps.find(in: blocks) == nil)
    }

    @Test func bothBoldOwnerSpellingsSeparateTheAction() throws {
        for step in ["**Host:** Send notes", "**Host**: Send notes"] {
            let parts = try #require(NextSteps.ownerAndAction(step))
            #expect(parts.owner == "Host")
            #expect(parts.action == "Send notes")
        }
    }

    @Test func onlyTheNamedListIsLiftedOut() throws {
        let before = markdownBlocks("# Plan\nKeep **this**.\n---\n1. First\n  - Detail")
        let after = markdownBlocks("## History\n- [x] Done\n- [ ] More")
        let list = markdownBlocks("## Next steps\n- **Host:** Send notes\n- [ ] Book room")
        let result = try #require(NextSteps.find(in: before + list + after))
        #expect(result.title == "Next steps")
        #expect(result.steps == ["**Host:** Send notes", "Book room"])
        #expect(result.rest == before + after)
    }
}
