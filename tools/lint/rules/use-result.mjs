export default {
  create(context) {
    return {
      CatchClause(node) {
        context.report({ node, message: "Capture the cause with ok or okSync and handle the result here." })
      },
    }
  },
}
